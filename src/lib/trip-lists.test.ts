import { expect, it } from 'vitest';
import { sortTripPacking, sortTripTodos, tripCosts } from './trip-lists';
import type { TripEntry, TripExpense, TripPackingItem, TripTodo } from './types';

const created = { trip_id: 'coast', created_by: 'a', created_at: '2026-12-01T00:00:00Z' };
const entry: TripEntry = {
  ...created, id: 'museum', title: 'Museum', day_number: 1, time: null, address: null, notes: null, link: null,
  cost_usd: 0.10, is_stay: false, end_day_number: null, updated_at: created.created_at,
};
const expense: TripExpense = { ...created, id: 'toll', name: 'Toll', amount_usd: 0.20 };

const later = '2026-12-02T00:00:00Z';
const todo = (id: string, name: string, assignee_id: string | null, done = false, created_at = created.created_at): TripTodo =>
  ({ ...created, id, name, assignee_id, done, created_at });
const packing = (id: string, name: string, checks: TripPackingItem['checks'], created_at = created.created_at): TripPackingItem =>
  ({ ...created, id, name, checks, created_at });

it('sorts to-dos within each completion group by added order, pinyin and case-insensitive names, or assignee', () => {
  const rows = [
    todo('5', 'ALPHA', 'b', false, later), todo('4', '\u5305', null), todo('3', '\u96e8\u8863', 'a'),
    todo('2', 'alpha', 'a'), todo('1', 'Zulu', null, true), todo('0', 'beta', 'b', true),
  ];
  expect(sortTripTodos(rows, 'added', 'a').map(row => row.id)).toEqual(['2', '3', '4', '5', '0', '1']);
  expect(sortTripTodos(rows, 'name', 'a').map(row => row.id)).toEqual(['4', '3', '2', '5', '0', '1']);
  expect(sortTripTodos(rows, 'who', 'a').map(row => row.id)).toEqual(['2', '3', '5', '4', '0', '1']);
  expect(rows.map(row => row.id)).toEqual(['5', '4', '3', '2', '1', '0']);
});

it('sorts packing within each completion group and counts only visible boxes for completion and bringers', () => {
  const mine = { member_id: 'a', checked: false };
  const partner = { member_id: 'b', checked: false };
  const rows = [
    packing('6', 'ALPHA', [partner], later),
    packing('5', '\u5305', [mine]),
    packing('4', '\u96e8\u8863', [{ ...mine, checked: true }, partner]),
    packing('3', 'alpha', [mine, { ...partner, checked: true, bringing: false }]),
    packing('2', 'beta', [{ ...partner, checked: true }]),
    packing('1', '\u5e3d\u5b50', [{ ...mine, checked: true }, { ...partner, bringing: false }]),
    packing('0', 'Zulu', [{ ...mine, checked: true }, { ...partner, checked: true }]),
  ];
  expect(sortTripPacking(rows, 'added', 'a').map(row => row.id)).toEqual(['3', '4', '5', '6', '0', '1', '2']);
  expect(sortTripPacking(rows, 'name', 'a').map(row => row.id)).toEqual(['5', '4', '3', '6', '1', '2', '0']);
  expect(sortTripPacking(rows, 'who', 'a').map(row => row.id)).toEqual(['3', '5', '6', '4', '1', '2', '0']);
  expect(rows.map(row => row.id)).toEqual(['6', '5', '4', '3', '2', '1', '0']);
});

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
