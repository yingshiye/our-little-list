import { beforeEach, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ calls: [] as { table: string; verb: string; payload?: Record<string, unknown> }[], responses: [] as { data: unknown; error: unknown }[], eq: vi.fn() }));
vi.mock('./account', () => ({ client: () => ({ from: (table: string) => {
  const result = () => Promise.resolve(db.responses.shift() ?? { data: { id: 'created' }, error: null });
  const query = { select: () => query, single: result, eq: (field: string, value: string) => { db.eq(table, field, value); return query; }, then: (resolve: (value: unknown) => unknown) => result().then(resolve) };
  return Object.fromEntries(['insert', 'update', 'upsert', 'delete'].map(verb => [verb, (payload?: Record<string, unknown>) => { db.calls.push({ table, verb, payload }); return query; }]));
} }) }));
const photos = vi.hoisted(() => ({ findPhotoPaths: vi.fn(), deletePhotoFiles: vi.fn() }));
vi.mock('./photos', () => photos);
import { emptyOption, quickAdd, saveOption, createList, deleteItem, deleteList, deleteOption } from './shopping';
import { saveStoreOption } from '../components/ShoppingForms';
import type { Option } from './types';
beforeEach(() => { db.calls.length = 0; db.responses.length = 0; vi.resetAllMocks(); });
it('name-only quick add creates no option', async () => { await quickAdd('l', 'u', ' Coat '); expect(db.calls).toEqual([{ table: 'items', verb: 'insert', payload: { list_id: 'l', owner_id: 'u', name: 'Coat' } }]); });
it('quick add creates and chooses its initial option', async () => { await quickAdd('l', 'u', 'Coat', emptyOption()); expect(db.calls.map(c => [c.table, c.verb])).toEqual([['items', 'insert'], ['options', 'insert'], ['items', 'update']]); expect(db.calls[2].payload).toEqual({ chosen_option_id: 'created' }); });
it('rolls back quick add when option creation fails', async () => { db.responses.push({ data: { id: 'i' }, error: null }, { data: null, error: { message: 'Write denied' } }); await expect(quickAdd('l', 'u', 'Coat', emptyOption())).rejects.toThrow('Write denied'); expect(db.calls.at(-1)).toMatchObject({ table: 'items', verb: 'delete' }); });
it('reports incomplete creation when cleanup also fails', async () => { db.responses.push({ data: { id: 'i' }, error: null }, { data: null, error: { message: 'Offline' } }, { data: null, error: { message: 'Offline' } }); await expect(quickAdd('l', 'u', 'Coat', emptyOption())).rejects.toThrow('saved incompletely'); });
it('refreshes price_checked_at only when price or currency changes', async () => { const input = emptyOption(); const previous = { ...input, id: 'o', price_checked_at: '2020-01-01' } as Option; await saveOption('i', input, previous); expect(db.calls[0].payload).not.toHaveProperty('price_checked_at'); await saveOption('i', { ...input, price: 10 }, previous); expect(db.calls[1].payload?.price_checked_at).toBeTruthy(); await saveOption('i', { ...input, currency: 'CNY' }, previous); expect(db.calls[2].payload?.price_checked_at).toBeTruthy(); });
it('normalizes product and map URLs as they are written', async () => {
  await saveOption('i', { ...emptyOption(), url: 'HTTPS://WWW.Example.COM/Item?Token=AbC', map_url: 'Maps.Example.COM/Place?ID=XyZ' });
  expect(db.calls[0].payload).toMatchObject({
    url: 'https://www.example.com/Item?Token=AbC',
    map_url: 'https://maps.example.com/Place?ID=XyZ',
  });
});
it('normalizes a bare product link in quick add', async () => {
  await quickAdd('l', 'u', 'Coat', { ...emptyOption(), url: 'Example.COM/Item?Token=AbC' });
  expect(db.calls[1].payload?.url).toBe('https://example.com/Item?Token=AbC');
});
it('rejects invalid links before writing an option and preserves an untouched legacy value', async () => {
  const input = { ...emptyOption(), url: 'javascript:alert(1)' };
  await expect(saveOption('i', input)).rejects.toThrow('Enter an http(s) link.');
  await expect(saveOption('i', { ...emptyOption(), map_url: 'not a URL' })).rejects.toThrow('Enter an http(s) map link.');
  expect(db.calls).toHaveLength(0);

  const previous = { ...input, id: 'legacy' } as Option;
  await saveOption('i', { ...input, price: 12 }, previous);
  expect(db.calls[0]).toMatchObject({ verb: 'update', payload: { url: input.url, price: 12 } });
});
it('creates an activity and the current user budget', async () => { await createList('u', 'space-a', { name: 'Sale', fx_cny_per_usd: 7.2, default_tax_rate: 8 }, 600); expect(db.calls[0].payload).toMatchObject({ created_by: 'u', space_id: 'space-a' }); expect(db.calls[1].payload).toMatchObject({ user_id: 'u', amount_usd: 600, list_id: 'created' }); });

it.each([
  [6, 'CNY'], [0, 'CNY'], [null, null],
] as const)('writes shipping amount %s with shipping currency %s', async (shipping_amount, currency) => {
  await saveStoreOption('item', { ...emptyOption(), currency: 'CNY', shipping_amount, shipping_currency: 'USD' });
  expect(db.calls).toHaveLength(1);
  expect(db.calls[0]).toMatchObject({
    table: 'options', verb: 'insert', payload: { item_id: 'item', currency: 'CNY', shipping_amount, shipping_currency: currency },
  });
});

it.each([
  [null, 'Budget write denied. Activity creation was undone; please retry.'],
  [{ message: 'Delete denied' }, 'Budget write denied. The activity was created, but its budget was not saved. Open activity settings to retry.'],
] as const)('rolls back after a failed budget write (cleanup error: %s)', async (cleanupError, message) => {
  db.responses.push(
    { data: { id: 'new-list' }, error: null },
    { data: null, error: { message: 'Budget write denied.' } },
    { data: null, error: cleanupError },
  );
  await expect(createList('u', 'space-a', { name: 'Sale', fx_cny_per_usd: 7.2, default_tax_rate: 8 }, 600))
    .rejects.toThrow(message);
  expect(db.calls.map(({ table, verb }) => [table, verb])).toEqual([
    ['lists', 'insert'], ['budgets', 'upsert'], ['lists', 'delete'],
  ]);
  expect(db.eq).toHaveBeenCalledExactlyOnceWith('lists', 'id', 'new-list');
});

it.each([
  ['items', deleteItem, { itemId: 'scope' }],
  ['lists', deleteList, { listId: 'scope' }],
] as const)('collects paths before deleting from %s and removes files after the database deletion', async (table, remove, scope) => {
  const paths = ['photo-full.jpg', 'photo-thumb.jpg'];
  photos.findPhotoPaths.mockImplementation(async () => {
    expect(db.calls).toEqual([]);
    return paths;
  });
  photos.deletePhotoFiles.mockImplementation(async () => {
    expect(db.calls).toEqual([{ table, verb: 'delete', payload: undefined }]);
  });
  await remove('scope');
  expect(photos.findPhotoPaths).toHaveBeenCalledExactlyOnceWith(scope);
  expect(photos.deletePhotoFiles).toHaveBeenCalledExactlyOnceWith(paths);
});

it('deletes an option without looking up or removing photo files', async () => {
  await deleteOption('option');
  expect(db.calls).toEqual([{ table: 'options', verb: 'delete', payload: undefined }]);
  expect(photos.findPhotoPaths).not.toHaveBeenCalled();
  expect(photos.deletePhotoFiles).not.toHaveBeenCalled();
});

it('does not remove files if deletion of their parent record fails', async () => {
  photos.findPhotoPaths.mockResolvedValue(['photo-full.jpg', 'photo-thumb.jpg']);
  db.responses.push({ data: null, error: { message: 'Delete denied' } });
  await expect(deleteItem('scope')).rejects.toThrow('Delete denied');
  expect(photos.deletePhotoFiles).not.toHaveBeenCalled();
});
