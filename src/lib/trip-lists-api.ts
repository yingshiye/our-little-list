import { client, postgrestError } from './account';
import { requireOnline } from './offline-network';
import type { TripLists } from './trip-lists';
import { changedFields } from './trips';
import type { Member, TripExpense, TripPackingItem, TripTodo } from './types';

const tables = { todos: 'trip_todos', packing: 'trip_packing_items', expenses: 'trip_expenses' } as const;
type ListKind = keyof typeof tables;
type ListRow<K extends ListKind> = TripLists[K][number];
type ExpenseInput = Pick<TripExpense, 'name' | 'amount_usd'>;
type TodoInput = Pick<TripTodo, 'name' | 'assignee_id'>;
type ListChanges = Partial<ExpenseInput & TodoInput & Pick<TripTodo, 'done'>>;
const packingFields = '*,checks:trip_packing_checks(member_id,checked,bringing)';
export const packingMigrationMessage = 'Trip lists are unavailable. Apply the trip lists migrations through 0005_packing_bringers and try again.';

function missingSchema(error: unknown) {
  return error instanceof Error && 'code' in error
    && ['42703', '42P01', 'PGRST200', 'PGRST202', 'PGRST205'].includes(String(error.code));
}

async function listRows<K extends ListKind>(kind: K, tripIds: string[]): Promise<ListRow<K>[]> {
  const rows: ListRow<K>[] = [];
  const pageSize = 250;
  const fields = kind === 'packing' ? packingFields : '*';
  // Bound URL length as well as result size when preloading unfinished trips.
  for (let start = 0; start < tripIds.length; start += 100) {
    const ids = tripIds.slice(start, start + 100);
    let after: string | undefined;
    do {
      let request = client().from(tables[kind]).select(fields).in('trip_id', ids).order('id').limit(pageSize);
      if (after) request = request.gt('id', after);
      const { data, error, status } = await request;
      if (error) throw await postgrestError(error, status);
      const page = data as unknown as ListRow<K>[];
      rows.push(...page);
      after = page.length === pageSize ? page[page.length - 1].id : undefined;
    } while (after);
  }
  return rows;
}

export async function loadTripLists(tripIds: string[]): Promise<Map<string, TripLists> | undefined> {
  try {
    const [todos, packing, expenses] = await Promise.all([
      listRows('todos', tripIds), listRows('packing', tripIds), listRows('expenses', tripIds),
    ]);
    const result = new Map(tripIds.map(id => [id, { todos: [], packing: [], expenses: [] } as TripLists]));
    for (const row of todos) result.get(row.trip_id)?.todos.push(row);
    for (const row of packing) result.get(row.trip_id)?.packing.push(row);
    for (const row of expenses) result.get(row.trip_id)?.expenses.push(row);
    return result;
  } catch (error) {
    if (missingSchema(error)) return undefined;
    throw error;
  }
}

export async function loadTripPartner(userId: string, spaceId: string): Promise<string | undefined> {
  const { data, error, status } = await client().from('space_members').select('user_id').eq('space_id', spaceId).neq('user_id', userId).limit(1);
  if (error) throw await postgrestError(error, status);
  return (data as Pick<Member, 'user_id'>[])[0]?.user_id;
}

export async function countTripListRows(tripId: string) {
  const counts = await Promise.all(Object.values(tables).map(async table => {
    const { count, error, status } = await client().from(table).select('id', { count: 'exact', head: true }).eq('trip_id', tripId);
    if (error) throw await writeError(error, status);
    if (count === null) throw new Error('Could not count all trip items. Try again.');
    return count;
  }));
  return counts.reduce((total, count) => total + count, 0);
}

async function writeError(error: { code: string; message: string }, status: number,
  migrationMessage = 'Trip lists are unavailable. Apply the trip lists migration and try again.') {
  const converted = await postgrestError(error, status);
  return missingSchema(converted) ? new Error(migrationMessage) : converted;
}

async function insertRow<K extends 'todos' | 'expenses'>(kind: K, tripId: string, userId: string, input: { name: string }) {
  requireOnline();
  const { data, error, status } = await client().from(tables[kind])
    .insert({ ...input, trip_id: tripId, created_by: userId }).select().single();
  if (error) throw await writeError(error, status);
  return data as ListRow<K>;
}

export const createTripTodo = (tripId: string, userId: string, name: string) => insertRow('todos', tripId, userId, { name });
export const createTripExpense = (tripId: string, userId: string, input: ExpenseInput) => insertRow('expenses', tripId, userId, input);

export async function createTripPackingItem(tripId: string, name: string, bringers: string[]) {
  requireOnline();
  const { data, error, status } = await client().rpc('create_trip_packing_item', { p_trip_id: tripId, p_name: name, p_bringers: bringers });
  if (error) throw await writeError(error, status);
  return data as TripPackingItem;
}

async function editRow<K extends Exclude<ListKind, 'packing'>>(kind: K, tripId: string, id: string, changes: ListChanges) {
  requireOnline();
  const table = client().from(tables[kind]);
  const request = Object.keys(changes).length ? table.update(changes).select() : table.select();
  const { data, error, status } = await request.eq('id', id).eq('trip_id', tripId).maybeSingle();
  if (error) throw await writeError(error, status);
  if (!data) throw new Error('This item was already deleted.');
  return data as unknown as ListRow<K>;
}

export const editTripTodo = (row: TripTodo, input: TodoInput) =>
  editRow('todos', row.trip_id, row.id, changedFields<TodoInput>(row, input));
export const editTripExpense = (row: TripExpense, input: ExpenseInput) =>
  editRow('expenses', row.trip_id, row.id, changedFields<ExpenseInput>(row, input));
export const tickTripTodo = (row: TripTodo, done: boolean) => editRow('todos', row.trip_id, row.id, { done });

export async function editTripPackingItem(itemId: string, changes: { name?: string; bringers?: string[] }) {
  requireOnline();
  const { data, error, status } = await client().rpc('edit_trip_packing_item', {
    p_item_id: itemId,
    ...(changes.name !== undefined && { p_name: changes.name }),
    ...(changes.bringers !== undefined && { p_bringers: changes.bringers }),
  });
  if (error) throw await writeError(error, status, packingMigrationMessage);
  return data as TripPackingItem;
}

export async function tickTripPackingItem(itemId: string, memberId: string, checked: boolean) {
  requireOnline();
  const { data, error, status } = await client().from('trip_packing_checks').update({ checked })
    .eq('item_id', itemId).eq('member_id', memberId).eq('bringing', true).select('checked').maybeSingle();
  if (error) throw await writeError(error, status, packingMigrationMessage);
  if (!data) throw new Error('This box is no longer available. Refresh the packing list.');
}

export async function deleteTripListRow(kind: ListKind, row: ListRow<ListKind>) {
  requireOnline();
  const { data, error, status } = await client().from(tables[kind]).delete()
    .eq('id', row.id).eq('trip_id', row.trip_id).select('id').maybeSingle();
  if (error) throw await writeError(error, status);
  if (!data) throw new Error('This item was already deleted.');
}
