import { beforeEach, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ calls: [] as { table: string; verb: string; payload?: Record<string, unknown> }[], responses: [] as { data: unknown; error: unknown }[] }));
vi.mock('./account', () => ({ client: () => ({ from: (table: string) => {
  const result = () => Promise.resolve(db.responses.shift() ?? { data: { id: 'created' }, error: null });
  const query = { select: () => query, single: result, eq: () => query, then: (resolve: (value: unknown) => unknown) => result().then(resolve) };
  return Object.fromEntries(['insert', 'update', 'upsert', 'delete'].map(verb => [verb, (payload?: Record<string, unknown>) => { db.calls.push({ table, verb, payload }); return query; }]));
} }) }));
import { emptyOption, quickAdd, saveOption, createList } from './shopping';
import type { Option } from './types';
beforeEach(() => { db.calls.length = 0; db.responses.length = 0; });
it('name-only quick add creates no option', async () => { await quickAdd('l', 'u', ' Coat '); expect(db.calls).toEqual([{ table: 'items', verb: 'insert', payload: { list_id: 'l', owner_id: 'u', name: 'Coat' } }]); });
it('quick add creates and chooses its initial option', async () => { await quickAdd('l', 'u', 'Coat', emptyOption()); expect(db.calls.map(c => [c.table, c.verb])).toEqual([['items', 'insert'], ['options', 'insert'], ['items', 'update']]); expect(db.calls[2].payload).toEqual({ chosen_option_id: 'created' }); });
it('rolls back quick add when option creation fails', async () => { db.responses.push({ data: { id: 'i' }, error: null }, { data: null, error: { message: 'Write denied' } }); await expect(quickAdd('l', 'u', 'Coat', emptyOption())).rejects.toThrow('Write denied'); expect(db.calls.at(-1)).toMatchObject({ table: 'items', verb: 'delete' }); });
it('reports incomplete creation when cleanup also fails', async () => { db.responses.push({ data: { id: 'i' }, error: null }, { data: null, error: { message: 'Offline' } }, { data: null, error: { message: 'Offline' } }); await expect(quickAdd('l', 'u', 'Coat', emptyOption())).rejects.toThrow('saved incompletely'); });
it('refreshes price_checked_at only when price or currency changes', async () => { const input = emptyOption(); const previous = { ...input, id: 'o', price_checked_at: '2020-01-01' } as Option; await saveOption('i', input, previous); expect(db.calls[0].payload).not.toHaveProperty('price_checked_at'); await saveOption('i', { ...input, price: 10 }, previous); expect(db.calls[1].payload?.price_checked_at).toBeTruthy(); await saveOption('i', { ...input, currency: 'CNY' }, previous); expect(db.calls[2].payload?.price_checked_at).toBeTruthy(); });
it('creates an activity and the current user budget', async () => { await createList('u', { name: 'Sale', fx_cny_per_usd: 7.2, default_tax_rate: 8 }, 600); expect(db.calls[0].payload?.created_by).toBe('u'); expect(db.calls[1].payload).toMatchObject({ user_id: 'u', amount_usd: 600, list_id: 'created' }); });
