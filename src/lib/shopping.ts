import { client } from './account';
import { deletePhotoFiles, findPhotoPaths, loadPhotos, retryPhotoCleanup } from './photos';
import { extractShare, safeUrl } from './stores';
import type { Budget, Item, List, Option, Photo } from './types';
export type NotebookData = { lists: List[]; budgets: Budget[]; items: Item[]; options: Option[]; photos: Photo[] };
export function errorMessage(error: unknown) {
  return error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Could not save your changes. Please try again.';
}
export function saveErrorMessage(error: unknown) {
  const message = errorMessage(error);
  return typeof navigator !== 'undefined' && navigator.onLine === false
    ? `You appear to be offline. ${message}`
    : message;
}
function check(error: unknown) { if (error) throw new Error(errorMessage(error)); }
export async function loadNotebook(): Promise<NotebookData> {
  const [lists, budgets, items, options, photos] = await Promise.all([
    client().from('lists').select('*').order('created_at', { ascending: false }),
    client().from('budgets').select('*'),
    client().from('items').select('*').order('created_at', { ascending: false }),
    client().from('options').select('*').order('created_at'),
    loadPhotos(),
  ]);
  [lists, budgets, items, options].forEach(result => check(result.error));
  return { lists: lists.data as List[], budgets: budgets.data as Budget[], items: items.data as Item[], options: options.data as Option[], photos };
}
export type ListInput = Pick<List, 'name' | 'fx_cny_per_usd' | 'default_tax_rate'>;
export type BudgetInput = Pick<Budget, 'amount_usd' | 'forwarding_amount' | 'forwarding_currency' | 'forwarding_paid'>;
export async function saveBudget(listId: string, userId: string, input: BudgetInput) {
  const { error } = await client().from('budgets').upsert({ ...input, list_id: listId, user_id: userId }); check(error);
}
export async function createList(userId: string, spaceId: string, input: ListInput, amount: number): Promise<List> {
  const { data, error } = await client().from('lists').insert({ ...input, created_by: userId, space_id: spaceId }).select().single(); check(error);
  try { await saveBudget(data.id, userId, { amount_usd: amount, forwarding_amount: null, forwarding_currency: null, forwarding_paid: false }); }
  catch (error) {
    const cleanup = await client().from('lists').delete().eq('id', data.id);
    throw new Error(`${errorMessage(error)}${cleanup.error ? ' The activity was created, but its budget was not saved. Open activity settings to retry.' : ' Activity creation was undone; please retry.'}`);
  }
  return data as List;
}
export async function saveList(id: string, input: ListInput) { const { error } = await client().from('lists').update(input).eq('id', id); check(error); }
export async function deleteList(id: string) {
  const paths = await findPhotoPaths({ listId: id });
  const { error } = await client().from('lists').delete().eq('id', id).select('id').single();
  check(error);
  await deletePhotoFiles(paths);
}
export type ItemInput = Pick<Item, 'name' | 'priority' | 'quantity' | 'notes' | 'status' | 'actual_amount' | 'actual_currency'>;
export async function saveItem(id: string, input: Partial<ItemInput & Pick<Item, 'chosen_option_id'>>) { const { error } = await client().from('items').update(input).eq('id', id); check(error); }
export async function deleteItem(id: string) {
  const paths = await findPhotoPaths({ itemId: id });
  const { error } = await client().from('items').delete().eq('id', id).select('id').single();
  check(error);
  await deletePhotoFiles(paths);
}
export type OptionInput = Omit<Option, 'id' | 'item_id' | 'created_at' | 'price_checked_at'>;
function savedLink(value: string | null, previous: string | null | undefined, normalize: (text: string) => string | undefined, message: string) {
  if (!value?.trim()) return null;
  const url = normalize(value);
  if (url) return url;
  // Allow other fields to be edited when an older row already has an invalid link.
  if (value === previous) return value;
  throw new Error(message);
}
export async function saveOption(itemId: string, input: OptionInput, previous?: Option): Promise<Option> {
  const url = savedLink(input.url, previous?.url, text => extractShare(text).url, 'Enter an http(s) link.');
  const map_url = savedLink(input.map_url, previous?.map_url, safeUrl, 'Enter an http(s) map link.');
  const payload = { ...input, url, map_url, ...(previous && previous.price === input.price && previous.currency === input.currency ? {} : { price_checked_at: new Date().toISOString() }) };
  const query = previous ? client().from('options').update(payload).eq('id', previous.id) : client().from('options').insert({ ...payload, item_id: itemId });
  const { data, error } = await query.select().single(); check(error); return data as Option;
}
export async function deleteOption(id: string) {
  const { error } = await client().from('options').delete().eq('id', id).select('id').single();
  check(error);
}
export async function quickAdd(listId: string, ownerId: string, name: string, option?: OptionInput): Promise<Item> {
  const { data, error } = await client().from('items').insert({ list_id: listId, owner_id: ownerId, name: name.trim() }).select().single(); check(error);
  if (option) {
    try { const chosen = await saveOption(data.id, option); await saveItem(data.id, { chosen_option_id: chosen.id }); }
    catch (error) {
      const cleanup = await client().from('items').delete().eq('id', data.id);
      throw new Error(`${errorMessage(error)}${cleanup.error ? ' The item was saved incompletely. Open its details before retrying.' : ' Item creation was undone; please retry.'}`);
    }
  }
  return data as Item;
}
const quickAddRollbacks = new Map<string, () => Promise<void>>();

export function rollBackQuickAdd(itemId: string) {
  const existing = quickAddRollbacks.get(itemId);
  if (existing) return existing();
  let pending: Promise<void> | undefined;

  async function undo() {
    await retryPhotoCleanup(itemId);
    const { error } = await client().from('items').delete().eq('id', itemId);
    check(error);
    quickAddRollbacks.delete(itemId);
    if (typeof window !== 'undefined') window.removeEventListener('online', whenOnline);
  }
  function retry() {
    return pending ??= undo().finally(() => { pending = undefined; });
  }
  function whenOnline() {
    void retry().catch(() => {});
  }
  quickAddRollbacks.set(itemId, retry);
  if (typeof window !== 'undefined') window.addEventListener('online', whenOnline);
  return retry();
}

export function emptyOption(): OptionInput {
  return { variant: null, store: null, price: 0, currency: 'USD', url: null, channel: 'online', address: null, map_url: null, hours_note: null, tax_rate: null, shipping_amount: null, shipping_currency: null };
}
export function readActivity(key: string) { if (typeof window === 'undefined') return null; try { return localStorage.getItem(key); } catch { return null; } }
export function rememberActivity(key: string, id: string) { if (typeof window === 'undefined') return; try { localStorage.setItem(key, id); } catch { /* Storage can be disabled in private browsing. */ } }
