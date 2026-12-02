import { expect, it } from 'vitest';
import { tripCosts } from './trip-lists';
import type { TripEntry, TripExpense } from './types';

const created = { trip_id: 'coast', created_by: 'a', created_at: '2026-12-01T00:00:00Z' };
const entry: TripEntry = {
  ...created, id: 'museum', title: 'Museum', day_number: 1, time: null, address: null, notes: null, link: null,
  cost_usd: 0.10, is_stay: false, end_day_number: null, updated_at: created.created_at,
};
const expense: TripExpense = { ...created, id: 'toll', name: 'Toll', amount_usd: 0.20 };

it('combines itinerary, stay and standalone costs, omits nulls, and reports the overspend in cents', () => {
  const entries = [entry, { ...entry, id: 'stay', title: 'Cabin', is_stay: true, cost_usd: 120.75 },
    { ...entry, id: 'free', title: 'Hike', cost_usd: null }];
  const result = tripCosts(entries, [expense], 100.99);
  expect(result).toMatchObject({ total: 121.05, over: 20.06, progress: 1, visible: true });
  expect(result.costs.map(cost => [cost.kind, cost.name])).toEqual([
    ['entry', 'Museum'], ['entry', 'Cabin'], ['expense', 'Toll'],
  ]);
  expect(tripCosts([entry], [expense], 0.30)).toMatchObject({ total: 0.30, over: 0, progress: 1 });
});

it('shows the sum without a budget, including a recorded zero cost, and hides an empty summary', () => {
  expect(tripCosts([], [expense], null)).toMatchObject({ total: 0.20, progress: null, over: 0, visible: true });
  expect(tripCosts([], [{ ...expense, amount_usd: 0 }], null)).toMatchObject({ total: 0, visible: true });
  expect(tripCosts([], [], null).visible).toBe(false);
  expect(tripCosts([], [], 0)).toMatchObject({ total: 0, progress: 0, visible: true });
});
