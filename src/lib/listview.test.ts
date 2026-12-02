import { describe, expect, it } from 'vitest';
import { budgetProgressWidths, filterItems, sortItems } from './listview';
import type { Item } from './types';

type TestItem = Pick<Item, 'name' | 'priority' | 'status' | 'owner_id' | 'created_at' | 'updated_at'>;
const row = (name: string, overrides: Partial<TestItem> = {}, priceUsd: number | null = null): { item: TestItem; priceUsd: number | null } => ({
  item: {
    name, priority: 'want', status: 'want', owner_id: 'alex',
    created_at: '2026-11-20T12:00:00Z', updated_at: '2026-11-21T12:00:00Z',
    ...overrides,
  },
  priceUsd,
});
const names = (rows: ReturnType<typeof row>[]) => rows.map(({ item }) => item.name);

describe('sortItems', () => {
  it('sorts mixed names by pinyin, alphabet and numeric value', () => {
    const rows = ['\u82f9\u679c', 'Banana', '\u9999\u8549', 'apple', 'Item 10', 'Item 2'].map(name => row(name));
    expect(names(sortItems(rows, 'name', 'asc'))).toEqual(['\u82f9\u679c', '\u9999\u8549', 'apple', 'Banana', 'Item 2', 'Item 10']);
  });

  const prices = [
    row('Unpriced older', { created_at: '2026-11-15T12:00:00Z' }),
    row('Expensive', {}, 125),
    row('Unchosen newer', { created_at: '2026-11-19T12:00:00Z' }),
    row('Cheap', {}, 20),
    row('Unpriced newest', { created_at: '2026-11-20T12:00:00Z' }),
  ];
  it.each([
    ['asc', 'Cheap', 'Expensive'],
    ['desc', 'Expensive', 'Cheap'],
  ] as const)('keeps unchosen and unpriced items newest-first at the end of %s price sorting', (direction, first, second) => {
    expect(names(sortItems(prices, 'price', direction))).toEqual([first, second, 'Unpriced newest', 'Unchosen newer', 'Unpriced older']);
  });

  it('keeps equal prices in input order in both directions', () => {
    const rows = [row('Z', {}, 25), row('A', {}, 25), row('B', {}, 25)];
    expect(sortItems(rows, 'price', 'asc')).toEqual(rows);
    expect(sortItems(rows, 'price', 'desc')).toEqual(rows);
  });

  it('sorts by added time both ways without changing the input', () => {
    const rows = [
      row('New', { created_at: '2026-11-21T12:00:00Z' }),
      row('Old', { created_at: '2026-11-19T12:00:00Z' }),
      row('Middle'),
    ];
    expect(names(sortItems(rows, 'added', 'asc'))).toEqual(['Old', 'Middle', 'New']);
    expect(names(sortItems(rows, 'added', 'desc'))).toEqual(['New', 'Middle', 'Old']);
    expect(names(rows)).toEqual(['New', 'Old', 'Middle']);
  });

  it('orders priorities and preserves ties', () => {
    const rows = [row('Want 1'), row('Deal', { priority: 'if_deal' }), row('Want 2'), row('Must', { priority: 'must' })];
    expect(names(sortItems(rows, 'priority', 'asc'))).toEqual(['Must', 'Want 1', 'Want 2', 'Deal']);
    expect(names(sortItems(rows, 'priority', 'desc'))).toEqual(['Deal', 'Want 1', 'Want 2', 'Must']);
  });

  it('uses the workflow order for status', () => {
    const rows = [
      row('Returned', { status: 'returned' }), row('Want'), row('Cancelled', { status: 'cancelled' }),
      row('Arrived', { status: 'arrived' }), row('Ordered', { status: 'ordered' }),
    ];
    expect(names(sortItems(rows, 'status', 'asc'))).toEqual(['Want', 'Ordered', 'Arrived', 'Cancelled', 'Returned']);
  });

  it('sorts by modification time independently of added time', () => {
    const rows = [row('Recently added', { updated_at: '2026-11-20T12:00:00Z' }), row('Recently edited')];
    expect(names(sortItems(rows, 'updated', 'desc'))).toEqual(['Recently edited', 'Recently added']);
    expect(names(sortItems(rows, 'updated', 'asc'))).toEqual(['Recently added', 'Recently edited']);
  });

  it('handles an empty list', () => expect(sortItems([], 'added', 'desc')).toEqual([]));
});

describe('filterItems', () => {
  const rows = [
    row('Wanted', { priority: 'must' }),
    row('Ordered', { status: 'ordered', owner_id: 'sam' }),
    row('Ordered deal', { status: 'ordered', priority: 'if_deal', owner_id: 'sam' }),
    row('Returned', { status: 'returned', priority: 'must', owner_id: 'sam' }),
  ];

  it('uses OR within a field and AND between fields', () => {
    expect(names(filterItems(rows, { statuses: ['want', 'ordered'], priorities: ['must', 'want'] }))).toEqual(['Wanted', 'Ordered']);
  });

  it('filters by owner and combines it with the other fields', () => {
    expect(names(filterItems(rows, { ownerId: 'sam' }))).toEqual(['Ordered', 'Ordered deal', 'Returned']);
    expect(names(filterItems(rows, { ownerId: 'sam', statuses: ['want', 'ordered'], priorities: ['must', 'want'] }))).toEqual(['Ordered']);
  });

  it('treats empty conditions as no filter and accepts an empty list', () => {
    expect(filterItems(rows, { statuses: [], priorities: [], ownerId: '' })).toEqual(rows);
    expect(filterItems([], { ownerId: 'sam' })).toEqual([]);
  });
});

describe('budgetProgressWidths', () => {
  it.each([
    ['zero budget', 0, 100, 100, 0, 0],
    ['zero spent', 1000, 0, 222, 0, 22.2],
    ['exactly on budget', 100, 25, 75, 25, 75],
    ['spent alone exceeds the budget', 100, 125, 20, 100, 0],
    ['planned spending is truncated at 100% total', 100, 25, 100, 25, 75],
  ] as const)('calculates widths for %s', (_case, budget, spent, expected, spentWidth, expectedWidth) => {
    const widths = budgetProgressWidths(budget, spent, expected);
    expect(widths.spentWidth).toBeCloseTo(spentWidth);
    expect(widths.expectedWidth).toBeCloseTo(expectedWidth);
  });
});
