import type { Item } from '../lib/types';

export const statuses = { want: 'To buy', ordered: 'Ordered', arrived: 'Arrived', cancelled: 'Cancelled', returned: 'Returned' } satisfies Record<Item['status'], string>;
export const priorities = { must: 'Must buy', want: 'Want', if_deal: 'If deal' } satisfies Record<Item['priority'], string>;

export function StatusTag({ status }: { status: Item['status'] }) {
  return <span className="tag-status" data-status={status}>{status === 'arrived' && <span aria-hidden="true">✓ </span>}{statuses[status]}</span>;
}
