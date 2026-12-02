import { beforeEach, expect, it, vi } from 'vitest';
import {
  createTripExpense, createTripPackingItem, createTripTodo, deleteTripListRow, editTripExpense, editTripTodo,
  editTripPackingItem, tickTripPackingItem, tickTripTodo,
} from './trip-lists-api';
import { countTripItems } from './trips-api';
import { setPackingCheck } from './trip-lists';

const { from, rpc, query, postgrestError } = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), postgrestError: vi.fn(),
  query: { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), update: vi.fn() },
}));
vi.mock('./account', () => ({ client: () => ({ from, rpc }), postgrestError }));

const row = { id: 'row', trip_id: 'trip', created_by: 'a', name: 'Name', created_at: '2026-12-01T00:00:00Z' };
const item = { ...row, checks: [{ member_id: 'a', checked: false }, { member_id: 'b', checked: false }] };
const todo = { ...row, done: false, assignee_id: null };
const expense = { ...row, amount_usd: 7 };

beforeEach(() => {
  vi.resetAllMocks();
  from.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.update.mockReturnValue(query);
});

it('writes each packing column using its own item and member key', async () => {
  query.maybeSingle.mockResolvedValue({ data: { checked: true }, error: null });
  await Promise.all([tickTripPackingItem(row.id, 'a', true), tickTripPackingItem(row.id, 'b', true)]);
  expect(from.mock.calls).toEqual([['trip_packing_checks'], ['trip_packing_checks']]);
  expect(query.update.mock.calls).toEqual([[{ checked: true }], [{ checked: true }]]);
  expect(query.eq.mock.calls).toEqual([
    ['item_id', row.id], ['member_id', 'a'], ['bringing', true],
    ['item_id', row.id], ['member_id', 'b'], ['bringing', true],
  ]);
  const first = setPackingCheck([item], row.id, 'b', true);
  expect(setPackingCheck(first, row.id, 'a', true)[0].checks).toEqual([
    { member_id: 'a', checked: true }, { member_id: 'b', checked: true },
  ]);
});

it('creates packing items and their members in a single RPC', async () => {
  rpc.mockResolvedValue({ data: item, error: null });
  await expect(createTripPackingItem(row.trip_id, row.name, ['a', 'b'])).resolves.toEqual(item);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('create_trip_packing_item', {
    p_trip_id: row.trip_id, p_name: row.name, p_bringers: ['a', 'b'],
  });
  expect(from).not.toHaveBeenCalled();
});

it('patches only user edits and reports a deletion even for an unchanged draft', async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: { ...todo, name: 'Rename', assignee_id: 'b', done: true }, error: null })
    .mockResolvedValueOnce({ data: null, error: null });
  rpc.mockResolvedValue({ error: { code: 'P0002', message: 'This packing item was already deleted.' }, status: 400 });
  postgrestError.mockImplementation(async error => Object.assign(new Error(error.message), error));
  await expect(editTripTodo(todo, { name: 'Rename', assignee_id: null })).resolves.toMatchObject({ assignee_id: 'b', done: true });
  await expect(editTripExpense(expense, { name: row.name, amount_usd: 7.50 })).rejects.toThrow('already deleted');
  await expect(editTripPackingItem(item.id, {})).rejects.toThrow('already deleted');
  expect(query.update.mock.calls).toEqual([[{ name: 'Rename' }], [{ amount_usd: 7.50 }]]);
});

it('points to migration 0005 when editing or ticking before it has been applied', async () => {
  postgrestError.mockImplementation(async error => Object.assign(new Error(error.message), error));
  rpc.mockResolvedValue({ error: { code: 'PGRST202', message: 'Missing function' }, status: 404 });
  query.maybeSingle.mockResolvedValue({ error: { code: '42703', message: 'Missing column' }, status: 400 });
  await expect(editTripPackingItem(item.id, { name: 'Boots' })).rejects.toThrow('Apply the trip lists migrations through 0005_packing_bringers');
  await expect(tickTripPackingItem(item.id, 'a', true)).rejects.toThrow('Apply the trip lists migrations through 0005_packing_bringers');
});

it('counts itinerary, to-dos, packing items, and expenses once each for the trip delete confirmation', async () => {
  const counts: Record<string, number> = { trip_entries: 2, trip_todos: 1, trip_packing_items: 3, trip_expenses: 4 };
  from.mockImplementation((table: string) => ({
    select: () => ({ eq: (_column: string, id: string) => {
      expect(id).toBe('trip');
      return { count: counts[table], error: null };
    } }),
  }));
  await expect(countTripItems('trip')).resolves.toBe(10);
  expect(from.mock.calls).toEqual([['trip_entries'], ['trip_todos'], ['trip_packing_items'], ['trip_expenses']]);
});

it('blocks every new mutation before sending a request while disconnected', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  try {
    const attempts = await Promise.allSettled([
      createTripTodo('trip', 'a', 'Todo'), editTripTodo(todo, todo), tickTripTodo(todo, true),
      createTripPackingItem('trip', 'Boots', ['a', 'b']), editTripPackingItem(item.id, { bringers: ['a'] }),
      tickTripPackingItem(item.id, 'b', true), createTripExpense('trip', 'a', expense),
      editTripExpense(expense, expense), deleteTripListRow('expenses', expense),
    ]);
    expect(attempts.map(attempt => attempt.status)).toEqual(Array(9).fill('rejected'));
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
