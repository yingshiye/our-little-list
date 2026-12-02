import type { TripEntry, TripExpense, TripPackingCheck, TripPackingItem, TripTodo } from './types';

export type TripLists = { todos: TripTodo[]; packing: TripPackingItem[]; expenses: TripExpense[] };
export const emptyTripLists: TripLists = { todos: [], packing: [], expenses: [] };

export const packingBringers = (item: TripPackingItem) => item.checks.filter(box => box.bringing !== false);

export const tripSortLabels = { added: 'Added', name: 'Name', who: 'Who' };
export type TripSort = keyof typeof tripSortLabels;

const names = new Intl.Collator(['zh-u-co-pinyin', 'en'], { numeric: true, sensitivity: 'base' });
type SortableRow = Pick<TripTodo, 'created_at' | 'id' | 'name'>;

const addedFirst = (a: SortableRow, b: SortableRow) =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

function sortTripRows<Row extends SortableRow>(rows: readonly Row[], sort: TripSort,
  done: (row: Row) => boolean, who: (row: Row) => number) {
  const withinGroup = sort === 'name' ? (a: Row, b: Row) => names.compare(a.name, b.name)
    : sort === 'who' ? (a: Row, b: Row) => who(a) - who(b) : () => 0;
  return [...rows].sort((a, b) => Number(done(a)) - Number(done(b)) || withinGroup(a, b) || addedFirst(a, b));
}

export function sortTripTodos(rows: readonly TripTodo[], sort: TripSort, me: string,
  done = (row: TripTodo) => row.done) {
  return sortTripRows(rows, sort, done, row => row.assignee_id === me ? 0 : row.assignee_id ? 1 : 2);
}

export function sortTripPacking(rows: readonly TripPackingItem[], sort: TripSort, me: string,
  checked = (_row: TripPackingItem, box: TripPackingCheck) => box.checked) {
  return sortTripRows(rows, sort, row => packingBringers(row).every(box => checked(row, box)), row => {
    const bringers = packingBringers(row);
    if (bringers.length === 1) return bringers[0].member_id === me ? 0 : 1;
    return 2;
  });
}

export function tripCosts(entries: TripEntry[], expenses: TripExpense[], budget: number | null) {
  const costs = [
    ...entries.flatMap(entry => entry.cost_usd === null ? [] : [{
      kind: 'entry' as const, row: entry, name: entry.title, amount: entry.cost_usd,
    }]),
    ...expenses.map(expense => ({
      kind: 'expense' as const, row: expense, name: expense.name, amount: expense.amount_usd,
    })),
  ];
  const sum = costs.reduce((total, cost) => total + cost.amount, 0);
  // Compare amounts at the same cent precision shown in the budget bar.
  const cents = (amount: number) => Math.round(Number(amount.toFixed(8)) * 100);
  const total = cents(sum) / 100;
  const over = budget === null ? 0 : Math.max(0, cents(sum) - cents(budget)) / 100;
  const progress = budget === null ? null : budget === 0 ? Number(total > 0) : Math.min(1, total / budget);
  return { costs, total, over, progress, budget, visible: budget !== null || costs.length > 0 };
}

export function upsertTripRow<T extends { id: string }>(rows: T[], saved: T) {
  return [...rows.filter(row => row.id !== saved.id), saved];
}

export function setPackingCheck(items: TripPackingItem[], itemId: string, memberId: string, checked: boolean) {
  return items.map(item => item.id === itemId ? {
    ...item, checks: item.checks.map(box => box.member_id === memberId ? { ...box, checked } : box),
  } : item);
}
