import type { TripEntry, TripExpense, TripPackingItem, TripTodo } from './types';

export type TripLists = { todos: TripTodo[]; packing: TripPackingItem[]; expenses: TripExpense[] };
export const emptyTripLists: TripLists = { todos: [], packing: [], expenses: [] };

export const packingBringers = (item: TripPackingItem) => item.checks.filter(box => box.bringing !== false);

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
