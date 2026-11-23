import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FocusError, useFeedback } from './Feedback';
import { priorities, statuses } from './ItemLabels';
import { WritingControl } from './MotionFeedback';
import type { Budget, Currency, Item, List, Option } from '../lib/types';
import { uploadPhoto } from '../lib/photos';
import { createList, deleteList, emptyOption, errorMessage, quickAdd, saveBudget, saveItem, saveList, saveOption, type OptionInput } from '../lib/shopping';
import { detectStore, extractShare, formatStoreShipping, latestStoreOption, prefillStore, storeNames } from '../lib/stores';
export function useWrite() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const writing = useRef(false);
  async function run(action: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true); setError('');
    try { await action(); } catch (e) { setError(errorMessage(e)); } finally { writing.current = false; setBusy(false); }
  }
  return { busy, error, run };
}
export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}</label>; }
export function Amount({ name, value, required = false, max }: { name: string; value?: number | null; required?: boolean; max?: number }) { return <input name={name} type="number" inputMode="decimal" min="0" max={max} step="any" defaultValue={value ?? ''} required={required} />; }
export function CurrencySelect({ name, value }: { name: string; value?: Currency | null }) { return <select name={name} defaultValue={value ?? 'USD'}><option>USD</option><option>CNY</option></select>; }
const num = (f: FormData, key: string) => Number(f.get(key));
const nullableNum = (f: FormData, key: string) => f.get(key) === '' || f.get(key) === null ? null : num(f, key);
const str = (f: FormData, key: string) => String(f.get(key) ?? '').trim();
export function ConfirmDelete({ label, buttonLabel, busy, onDelete }: { label: string; buttonLabel?: string; busy: boolean; onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const compact = label === 'photo';
  return confirm ? <div className="confirmation" role="group" aria-label={`Confirm ${label}`}>
    <p>Delete {label}?{!compact && ' This cannot be undone.'}</p>
    <div className="confirmation-actions">
      <button type="button" className="danger" aria-label="Confirm delete" disabled={busy} onClick={onDelete}>{compact ? 'Delete' : 'Confirm delete'}</button>
      <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Keep it</button>
    </div>
  </div> : <button type="button" className="danger" aria-label={buttonLabel === "Remove" ? `Remove ${label}` : `Delete ${label}`} disabled={busy} onClick={() => setConfirm(true)}>{buttonLabel ?? `Delete ${label}`}</button>;
}
export function ActivityForm({ list, budget, userId, hasActivities = false, defaultFx, showForwarding = false, onSaved, onDeleted }: { list?: List; budget?: Budget; userId: string; hasActivities?: boolean; defaultFx?: number; showForwarding?: boolean; onSaved: (id: string) => Promise<void>; onDeleted?: () => Promise<void> }) {
  const w = useWrite();
  const notice = useFeedback();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
    void w.run(async () => {
      notice.clear();
      const input = { name: str(f, 'name'), fx_cny_per_usd: num(f, 'fx'), default_tax_rate: num(f, 'tax') };
      if (!input.name || !(input.fx_cny_per_usd > 0)) throw new Error('Enter a name and an exchange rate greater than zero.');
      if (!list) { const created = await createList(userId, input, num(f, 'budget')); await onSaved(created.id); }
      else {
        await saveList(list.id, input);
        try { await saveBudget(list.id, userId, { amount_usd: num(f, 'budget'), forwarding_amount: showForwarding ? nullableNum(f, 'forwarding') : budget?.forwarding_amount ?? null, forwarding_currency: showForwarding ? str(f, 'forwardingCurrency') as Currency : budget?.forwarding_currency ?? null, forwarding_paid: showForwarding ? f.has('paid') : budget?.forwarding_paid ?? false }); }
        catch (e) { throw new Error(`Activity details saved, but your budget was not saved: ${errorMessage(e)}`); }
        await onSaved(list.id);
        notice.show();
        form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus({ preventScroll: true });
      }
    });
  }
  return <section><h1>{list ? 'Activity settings' : hasActivities ? 'New activity' : 'Start your first activity'}</h1><form onSubmit={submit}>
    <Field label="Activity name"><input name="name" required defaultValue={list?.name ?? 'Black Friday 2026'} /></Field>
    <Field label="1 USD = ? CNY"><input name="fx" type="number" inputMode="decimal" min="0" step="any" required defaultValue={list?.fx_cny_per_usd ?? defaultFx ?? ''} /></Field>
    <p className="hint">Enter the rate yourself, e.g. from your bank app. A slightly lower number keeps CNY items on the safe side.</p>
    <Field label="Default tax rate (%)"><Amount name="tax" value={list?.default_tax_rate ?? 8} max={30} required /></Field>
    <Field label="My budget (USD)"><Amount name="budget" value={budget?.amount_usd} required /></Field>
    {showForwarding && <fieldset><legend>Shipping from China</legend><Field label="Shipping amount"><Amount name="forwarding" value={budget?.forwarding_amount} /></Field><Field label="Shipping currency"><CurrencySelect name="forwardingCurrency" value={budget?.forwarding_currency} /></Field><label className="checkbox"><input type="checkbox" name="paid" defaultChecked={budget?.forwarding_paid} /> Already paid</label></fieldset>}
    <div className="activity-save">
      <WritingControl busy={w.busy}><button type="submit" aria-disabled={w.busy} aria-description={w.busy ? 'Saving…' : undefined}>{list ? 'Save settings' : 'Create activity'}</button></WritingControl>
      {notice.feedback}
    </div>
  </form>{list?.created_by === userId && <ConfirmDelete label="activity" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteList(list.id); await onDeleted?.(); }); }} />}{w.error && <FocusError message={w.error} />}</section>;
}
export function QuickAdd({ listId, userId, refresh, onAdded }: { listId: string; userId: string; onAdded?: (id: string) => void; refresh: () => Promise<void> }) {
  const [name, setName] = useState(''), [url, setUrl] = useState(''), [price, setPrice] = useState(''), [currency, setCurrency] = useState<Currency>('USD'); const w = useWrite();
  const notice = useFeedback();
  const nameInput = useRef<HTMLInputElement>(null);
  const committed = useRef<{ draft: string; file?: File; id: string; warning: string } | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [photoWarning, setPhotoWarning] = useState('');
  function link(text: string) { const share = extractShare(text); setUrl(share.url || text); if (share.url) { setCurrency(detectStore(share.url).currency); if (!name.trim() && share.name) setName(share.name); } }
  function submit(e: FormEvent) { e.preventDefault(); void w.run(async () => {
    notice.clear();
    setPhotoWarning('');
    if (!name.trim()) throw new Error('Enter an item name.');
    if (url && !extractShare(url).url) throw new Error('Enter an http(s) product link.');
    const file = photoInput.current?.files?.[0];
    const draft = JSON.stringify([name, url, price, currency]);
    // A refresh can fail after the insert has committed. Retry that read without adding a second wish.
    if (committed.current?.draft !== draft || committed.current.file !== file) {
      const option = url || price !== '' ? { ...emptyOption(), ...detectStore(url), url: url || null, price: price === '' ? 0 : Number(price), currency } : undefined;
      const item = await quickAdd(listId, userId, name, option);
      const result = { draft, file, id: item.id, warning: '' };
      committed.current = result;
      if (file) {
        try {
          await uploadPhoto({ ownerId: userId, itemId: item.id, file });
        } catch (error) {
          result.warning = `Saved, but the photo didn't upload. Add it from the details page. ${errorMessage(error)}`;
        }
      }
    }
    const result = committed.current;
    await refresh();
    committed.current = null;
    setPhotoWarning(result.warning);
    if (photoInput.current) photoInput.current.value = '';
    setName(''); setUrl(''); setPrice(''); setCurrency('USD'); nameInput.current?.focus({ preventScroll: true });
    onAdded?.(result.id);
    if (!result.warning) notice.show(`Added "${Array.from(name.trim()).slice(0, 30).join('')}"`);
  }); }
  return <section className="quick-add" id="quick-add" tabIndex={-1}><h2>Catch a wish</h2><form onSubmit={submit}><Field label="Item name"><input name="wish-name" ref={nameInput} required value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Product link or share text (optional)"><input value={url} onChange={e => link(e.target.value)} /></Field><div className="form-row"><Field label="Price (optional)"><input type="number" inputMode="decimal" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)} /></Field><Field label="Currency"><select value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option>USD</option><option>CNY</option></select></Field></div><p className="hint">A link without a price starts at 0. Add its price in the details.</p><Field label="Photo (optional)"><input ref={photoInput} type="file" accept="image/*" disabled={w.busy} /></Field><WritingControl busy={w.busy}><button disabled={w.busy} aria-description={w.busy ? 'Adding…' : undefined}>Add item</button></WritingControl>{!photoWarning && notice.feedback}{photoWarning && <FocusError message={photoWarning} />}{w.error && <FocusError message={w.error} />}</form></section>;
}
function RadioPills<Value extends string>({ label, name, labels, selected, onChange }: {
  label: string; name: string; labels: Record<Value, string>; selected: Value; onChange: (value: Value) => void;
}) {
  return <fieldset className="radio-pills"><legend>{label}</legend><div className="form-pills">
    {(Object.keys(labels) as Value[]).map(value => <label key={value}>
      <input className="visually-hidden" type="radio" name={name} value={value} checked={selected === value} onChange={() => onChange(value)} />
      <span>{labels[value]}</span>
    </label>)}
  </div></fieldset>;
}

export function ItemForm({ item, refresh, onSaved }: { item: Item; refresh: () => Promise<void>; onSaved?: (button: HTMLButtonElement) => void }) {
  const notice = useFeedback();
  const w = useWrite();
  const [priority, setPriority] = useState(item.priority);
  const [status, setStatus] = useState(item.status);
  const [quantity, setQuantity] = useState(String(item.quantity));
  const quantityId = useId();
  function stepQuantity(delta: number) {
    setQuantity(value => String(value === '' ? 1 : Math.max(1, Math.trunc(Number(value)) + delta)));
  }
  return <form onSubmit={e => { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); notice.clear(); void w.run(async () => {
    await saveItem(item.id, { name: str(f, 'name'), priority, quantity: num(f, 'quantity'), notes: str(f, 'notes') || null, status, actual_amount: ['ordered', 'arrived'].includes(status) ? nullableNum(f, 'actual') : item.actual_amount, actual_currency: ['ordered', 'arrived'].includes(status) ? str(f, 'actualCurrency') as Currency : item.actual_currency }); await refresh(); notice.show();
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (button && onSaved) onSaved(button);
    else button?.focus({ preventScroll: true });
  }); }}>
    <Field label="Item name"><input name="name" required defaultValue={item.name} /></Field>
    <RadioPills label="Priority" name="priority" labels={priorities} selected={priority} onChange={setPriority} />
    <div className="field"><label htmlFor={quantityId}>Quantity</label><div className="quantity-stepper">
      <button type="button" aria-label="Decrease quantity" onClick={() => stepQuantity(-1)}>−</button>
      <input id={quantityId} name="quantity" type="number" inputMode="numeric" min="1" step="1" required value={quantity} onChange={e => setQuantity(e.target.value)} />
      <button type="button" aria-label="Increase quantity" onClick={() => stepQuantity(1)}>+</button>
    </div></div>
    <Field label="Notes"><textarea name="notes" defaultValue={item.notes ?? ''} /></Field>
    <RadioPills label="Status" name="status" labels={statuses} selected={status} onChange={setStatus} />
    {['ordered', 'arrived'].includes(status) && <fieldset><legend>Actual total spent (including shipping)</legend><Field label="Actual amount"><Amount name="actual" value={item.actual_amount} /></Field><Field label="Actual currency"><CurrencySelect name="actualCurrency" value={item.actual_currency} /></Field></fieldset>}
    <WritingControl busy={w.busy}><button type="submit" aria-disabled={w.busy}>Save item</button></WritingControl>{notice.feedback}{w.error && <FocusError message={w.error} />}
  </form>;
}
export function OptionForm({ itemId, previous, history, onSaved, onCancel }: { itemId: string; previous?: Option; history: readonly Option[]; onSaved: (saved: Option) => Promise<void>; onCancel: () => void }) {
  const notice = useFeedback();
  const stored = useRef(previous);
  const pendingStore = useRef(false);
  const storeListId = useId();
  const [autoStore, setAutoStore] = useState(!previous?.store?.trim());
  const [draft, setDraft] = useState<Omit<OptionInput, 'channel'> & { channel: Option['channel'] | null }>(() => {
    // A stored price of 0 means "not entered yet", so show an empty field instead of "0".
    if (!previous) return { ...emptyOption(), price: NaN, channel: null };
    const { id: _id, item_id: _itemId, created_at: _createdAt, price_checked_at: _checkedAt, ...input } = previous;
    return input.price > 0 ? input : { ...input, price: NaN };
  }); const w = useWrite();
  const lastTax = latestStoreOption(history, option => option.tax_rate != null)?.tax_rate;
  const lastShipping = latestStoreOption(history, option => option.shipping_amount != null);
  function text(key: 'variant' | 'address' | 'map_url' | 'hours_note', label: string) { return <Field label={label}><input value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value || null })} /></Field>; }
  function editStore(store: string) {
    setAutoStore(!store.trim());
    pendingStore.current = true;
    setDraft(current => ({ ...current, store: store || null }));
  }
  function completeStore() {
    if (!pendingStore.current) return draft;
    pendingStore.current = false;
    const input = prefillStore(draft, draft.store ?? '', history);
    setDraft(input);
    return input;
  }
  function editLink(value: string) {
    const { url } = extractShare(value);
    setDraft(current => {
      const next = { ...current, url: url || value || null };
      if (!url) return next;
      const detected = detectStore(url);
      return { ...next, currency: detected.currency, store: autoStore ? detected.store || null : current.store };
    });
  }
  return <form className="option-form" onSubmit={e => {
    e.preventDefault();
    const form = e.currentTarget;
    notice.clear();
    void w.run(async () => {
      const input = completeStore();
      if (input.url && !extractShare(input.url).url) throw new Error('Enter an http(s) link.');
      const saved = await saveOption(itemId, { ...input, channel: input.channel ?? 'online', shipping_currency: input.shipping_currency ?? (input.shipping_amount == null ? null : 'USD') }, stored.current);
      stored.current = saved;
      await onSaved(saved);
      notice.show();
      form.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus({ preventScroll: true });
    });
  }}>
    {text('variant', 'Style / size / color')}
    <Field label="Store"><input list={storeListId} value={draft.store ?? ''} onChange={e => editStore(e.target.value)} onBlur={completeStore} /></Field>
    <datalist id={storeListId}>{storeNames(history).map(name => <option key={name} value={name} />)}</datalist>
    <Field label="Product link or share text"><input value={draft.url ?? ''} onChange={e => editLink(e.target.value)} /></Field>
    <Field label="Price"><input name="store-price" type="number" inputMode="decimal" min="0" step="any" required value={Number.isNaN(draft.price) ? '' : draft.price} onChange={e => setDraft({ ...draft, price: e.target.value === '' ? NaN : Number(e.target.value) })} /></Field>
    <Field label="Currency"><select value={draft.currency} onChange={e => setDraft({ ...draft, currency: e.target.value as Currency })}><option>USD</option><option>CNY</option></select></Field>
    <Field label="Channel"><select value={draft.channel ?? ''} onChange={e => setDraft({ ...draft, channel: (e.target.value || null) as Option['channel'] | null })}><option value="" disabled>Online (default)</option><option value="online">Online</option><option value="in_person">In person</option></select></Field>
    {draft.channel === 'in_person' && <>{text('address', 'Address')}{text('map_url', 'Map link')}{text('hours_note', 'Hours note')}</>}
    <Field label="Tax rate (%) — blank uses activity default"><input type="number" inputMode="decimal" min="0" max="30" step="any" value={draft.tax_rate ?? ''} onChange={e => setDraft({ ...draft, tax_rate: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
    <div className="form-pills" role="group" aria-label="Tax rate shortcuts">
      <button type="button" onClick={() => setDraft({ ...draft, tax_rate: 0 })}>0%</button>
      {lastTax != null && lastTax !== 0 && <button type="button" onClick={() => setDraft({ ...draft, tax_rate: lastTax })}>{lastTax}%</button>}
    </div>
    <Field label="Store shipping per order"><input type="number" inputMode="decimal" min="0" step="any" value={draft.shipping_amount ?? ''} onChange={e => setDraft({ ...draft, shipping_amount: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
    <div className="form-pills" role="group" aria-label="Store shipping shortcuts">
      <button type="button" onClick={() => setDraft({ ...draft, shipping_amount: 0 })}>Free</button>
      {lastShipping?.shipping_amount != null && lastShipping.shipping_amount !== 0 && <button type="button"
        onClick={() => setDraft({ ...draft, shipping_amount: lastShipping.shipping_amount, shipping_currency: lastShipping.shipping_currency ?? 'USD' })}>
        {formatStoreShipping(lastShipping.shipping_amount, lastShipping.shipping_currency)}
      </button>}
    </div>
    <Field label="Shipping currency"><select value={draft.shipping_currency ?? ''} onChange={e => setDraft({ ...draft, shipping_currency: e.target.value as Currency })}><option value="" disabled>USD (default)</option><option>USD</option><option>CNY</option></select></Field><p className="hint">Set shipping from China in activity settings.</p>
    <WritingControl busy={w.busy}><button type="submit" aria-disabled={w.busy}>Save store</button></WritingControl>{notice.feedback}<button type="button" disabled={w.busy} onClick={onCancel}>Cancel</button>{w.error && <FocusError message={w.error} />}
  </form>;
}
