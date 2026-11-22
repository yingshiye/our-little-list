import type { Item } from './types';

export const sortKeys = ['priority', 'price', 'name', 'status', 'added', 'updated'] as const;
export type SortKey = typeof sortKeys[number];
export type SortDirection = 'asc' | 'desc';
type ListRow = {
  item: Pick<Item, 'name' | 'priority' | 'status' | 'owner_id' | 'created_at' | 'updated_at'>;
  priceUsd: number | null;
};
export type ItemFilters = {
  statuses?: readonly Item['status'][];
  priorities?: readonly Item['priority'][];
  ownerId?: string;
};

const priorityOrder = ['must', 'want', 'if_deal'];
const statusOrder = ['want', 'ordered', 'arrived', 'cancelled', 'returned'];
const names = new Intl.Collator(['zh-u-co-pinyin', 'en'], { numeric: true, sensitivity: 'base' });
const byDate = (a: string, b: string) => Date.parse(a) - Date.parse(b);

export function sortItems<Row extends ListRow>(rows: readonly Row[], key: SortKey, direction: SortDirection): Row[] {
  const sign = direction === 'asc' ? 1 : -1;
  // Array.sort is stable and the input is already in newest-first order.
  return [...rows].sort((a, b) => {
    const left = a.item;
    const right = b.item;
    switch (key) {
      case 'priority': return sign * (priorityOrder.indexOf(left.priority) - priorityOrder.indexOf(right.priority));
      case 'name': return sign * names.compare(left.name, right.name);
      case 'status': return sign * (statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status));
      case 'added': return sign * byDate(left.created_at, right.created_at);
      case 'updated': return sign * byDate(left.updated_at, right.updated_at);
      case 'price':
        if (a.priceUsd === null && b.priceUsd === null) return byDate(right.created_at, left.created_at);
        if (a.priceUsd === null) return 1;
        if (b.priceUsd === null) return -1;
        return sign * (a.priceUsd - b.priceUsd);
    }
  });
}

export function filterItems<Row extends ListRow>(rows: readonly Row[], { statuses, priorities, ownerId }: ItemFilters): Row[] {
  return rows.filter(({ item }) =>
    (!statuses?.length || statuses.includes(item.status)) &&
    (!priorities?.length || priorities.includes(item.priority)) &&
    (!ownerId || item.owner_id === ownerId)
  );
}

export function budgetProgressWidths(budget: number, spent: number, expected: number) {
  if (budget <= 0) return { spentWidth: 0, expectedWidth: 0 };
  const spentWidth = Math.min(100, spent / budget * 100);
  const expectedWidth = Math.min(100 - spentWidth, expected / budget * 100);
  return { spentWidth, expectedWidth };
}
