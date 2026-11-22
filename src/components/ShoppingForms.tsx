import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { enter, fadeOut, settled, statusIn } from '../motion';
import { WritingControl } from './MotionFeedback';
import type { Budget, Currency, Item, List, Option } from '../lib/types';
import { uploadPhoto } from '../lib/photos';
import { createList, deleteList, emptyOption, errorMessage, quickAdd, saveBudget, saveItem, saveList, saveOption, type OptionInput } from '../lib/shopping';
import { detectStore, extractShare } from '../lib/stores';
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
  return confirm ? <div className="confirmation" role="group" aria-label={`Confirm ${label}`}><p>Delete {label}? This cannot be undone.</p><button type="button" disabled={busy} onClick={onDelete}>Confirm delete</button> <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Keep it</button></div> : <button type="button" aria-label={`Delete ${label}`} disabled={busy} onClick={() => setConfirm(true)}>{buttonLabel ?? `Delete ${label}`}</button>;
}
export function ActivityForm({ list, budget, userId, hasActivities = false, showForwarding = false, onSaved, onDeleted }: { list?: List; budget?: Budget; userId: string; hasActivities?: boolean; showForwarding?: boolean; onSaved: (id: string) => Promise<void>; onDeleted?: () => Promise<void> }) {
  const w = useWrite();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    void w.run(async () => {
      setSaved(false);
      const input = { name: str(f, 'name'), fx_cny_per_usd: num(f, 'fx'), default_tax_rate: num(f, 'tax') };
      if (!input.name || !(input.fx_cny_per_usd > 0)) throw new Error('Enter a name and an exchange rate greater than zero.');
      if (!list) { const created = await createList(userId, input, num(f, 'budget')); await onSaved(created.id); }
      else {
        await saveList(list.id, input);
        try { await saveBudget(list.id, userId, { amount_usd: num(f, 'budget'), forwarding_amount: showForwarding ? nullableNum(f, 'forwarding') : budget?.forwarding_amount ?? null, forwarding_currency: showForwarding ? str(f, 'forwardingCurrency') as Currency : budget?.forwarding_currency ?? null, forwarding_paid: showForwarding ? f.has('paid') : budget?.forwarding_paid ?? false }); }
        catch (e) { throw new Error(`Activity details saved, but your budget was not saved: ${errorMessage(e)}`); }
        await onSaved(list.id);
        setSaved(true);
      }
    });
  }
  return <section><h1>{list ? 'Activity settings' : hasActivities ? 'New activity' : 'Start your first activity'}</h1><form onSubmit={submit}>
    <Field label="Activity name"><input name="name" required defaultValue={list?.name ?? 'Black Friday 2026'} /></Field>
    <Field label="1 USD = ? CNY"><input name="fx" type="number" inputMode="decimal" min="0" step="any" required defaultValue={list?.fx_cny_per_usd ?? ''} /></Field>
    <p className="hint">Enter the rate yourself, e.g. from your bank app. A slightly lower number keeps CNY items on the safe side.</p>
    <Field label="Default tax rate (%)"><Amount name="tax" value={list?.default_tax_rate ?? 8} max={30} required /></Field>
    <Field label="My budget (USD)"><Amount name="budget" value={budget?.amount_usd} required /></Field>
    {showForwarding && <fieldset><legend>My international forwarding</legend><Field label="Forwarding amount"><Amount name="forwarding" value={budget?.forwarding_amount} /></Field><Field label="Forwarding currency"><CurrencySelect name="forwardingCurrency" value={budget?.forwarding_currency} /></Field><label className="checkbox"><input type="checkbox" name="paid" defaultChecked={budget?.forwarding_paid} /> Already paid</label></fieldset>}
    <div className="activity-save">
      <WritingControl busy={w.busy}><button disabled={w.busy} aria-description={w.busy ? 'Saving…' : undefined}>{list ? 'Save settings' : 'Create activity'}</button></WritingControl>
      {list && <>
        <span role="status" className="visually-hidden">{saved ? 'Saved ✓' : ''}</span>
        <AnimatePresence>{saved && <motion.span key="saved" className="save-notice" aria-hidden="true"
          initial={statusIn} animate={settled} exit={fadeOut} transition={enter}>Saved ✓</motion.span>}</AnimatePresence>
      </>}
    </div>
  </form>{list?.created_by === userId && <ConfirmDelete label="activity" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteList(list.id); await onDeleted?.(); }); }} />}{w.error && <p role="alert">{w.error}</p>}</section>;
}
export function QuickAdd({ listId, userId, refresh }: { listId: string; userId: string; refresh: () => Promise<void> }) {
  const [name, setName] = useState(''), [url, setUrl] = useState(''), [price, setPrice] = useState(''), [currency, setCurrency] = useState<Currency>('USD'); const w = useWrite();
  const photoInput = useRef<HTMLInputElement>(null);
  const [photoWarning, setPhotoWarning] = useState('');
  function link(text: string) { const share = extractShare(text); setUrl(share.url || text); if (share.url) { setCurrency(detectStore(share.url).currency); if (!name.trim() && share.name) setName(share.name); } }
  function submit(e: FormEvent) { e.preventDefault(); void w.run(async () => {
    setPhotoWarning('');
    if (!name.trim()) throw new Error('Please enter an item name.');
    if (url && !extractShare(url).url) throw new Error('Please enter an http(s) product link.');
    const file = photoInput.current?.files?.[0];
    const item = await quickAdd(listId, userId, name, url || price !== '' ? { ...emptyOption(), ...detectStore(url), url: url || null, price: price === '' ? 0 : Number(price), currency } : undefined);
    if (file) {
      try {
        await uploadPhoto({ ownerId: userId, itemId: item.id, file });
      } catch (error) {
        setPhotoWarning(`Saved, but the photo didn't upload. Add it from the details page. ${errorMessage(error)}`);
      }
    }
    if (photoInput.current) photoInput.current.value = '';
    setName(''); setUrl(''); setPrice(''); setCurrency('USD'); await refresh();
  }); }
  return <section className="quick-add" id="quick-add" tabIndex={-1}><h2>Catch a wish</h2><form onSubmit={submit}><Field label="Item name"><input required value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Product link or share text (optional)"><input value={url} onChange={e => link(e.target.value)} /></Field><div className="form-row"><Field label="Price (optional)"><input type="number" inputMode="decimal" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)} /></Field><Field label="Currency"><select value={currency} onChange={e => setCurrency(e.target.value as Currency)}><option>USD</option><option>CNY</option></select></Field></div><p className="hint">A link without a price starts at 0. Add its price in the details.</p><Field label="Photo (optional)"><input ref={photoInput} type="file" accept="image/*" disabled={w.busy} /></Field><WritingControl busy={w.busy}><button disabled={w.busy} aria-description={w.busy ? 'Adding…' : undefined}>Add item</button></WritingControl>{photoWarning && <p role="alert">{photoWarning}</p>}{w.error && <p role="alert">{w.error}</p>}</form></section>;
}
export function ItemForm({ item, refresh }: { item: Item; refresh: () => Promise<void> }) {
  const w = useWrite(); const [status, setStatus] = useState(item.status);
  return <form onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); void w.run(async () => {
    await saveItem(item.id, { name: str(f, 'name'), priority: str(f, 'priority') as Item['priority'], quantity: num(f, 'quantity'), coupon_code: str(f, 'coupon') || null, deadline: str(f, 'deadline') || null, notes: str(f, 'notes') || null, status, actual_amount: ['ordered', 'arrived'].includes(status) ? nullableNum(f, 'actual') : item.actual_amount, actual_currency: ['ordered', 'arrived'].includes(status) ? str(f, 'actualCurrency') as Currency : item.actual_currency }); await refresh();
  }); }}>
    <Field label="Item name"><input name="name" required defaultValue={item.name} /></Field><Field label="Priority"><select name="priority" defaultValue={item.priority}><option value="must">Must buy</option><option value="want">Want</option><option value="if_deal">If deal</option></select></Field><Field label="Quantity"><input name="quantity" type="number" min="1" step="1" required defaultValue={item.quantity} /></Field>
    <Field label="Coupon code"><input name="coupon" defaultValue={item.coupon_code ?? ''} /></Field><Field label="Deadline"><input name="deadline" type="date" defaultValue={item.deadline ?? ''} /></Field><Field label="Notes"><textarea name="notes" defaultValue={item.notes ?? ''} /></Field><Field label="Status"><select value={status} onChange={e => setStatus(e.target.value as Item['status'])}>{['want', 'ordered', 'arrived', 'cancelled', 'returned'].map(s => <option key={s}>{s}</option>)}</select></Field>
    {['ordered', 'arrived'].includes(status) && <fieldset><legend>Actual total spent (including shipping)</legend><Field label="Actual amount"><Amount name="actual" value={item.actual_amount} /></Field><Field label="Actual currency"><CurrencySelect name="actualCurrency" value={item.actual_currency} /></Field></fieldset>}
    <WritingControl busy={w.busy}><button disabled={w.busy}>Save item</button></WritingControl>{w.error && <p role="alert">{w.error}</p>}
  </form>;
}
export function OptionForm({ itemId, previous, onSaved, onCancel }: { itemId: string; previous?: Option; onSaved: () => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState<OptionInput>(() => {
    if (!previous) return emptyOption();
    const { id: _id, item_id: _itemId, created_at: _createdAt, price_checked_at: _checkedAt, ...input } = previous;
    return input;
  }); const w = useWrite();
  function text(key: 'variant' | 'store' | 'address' | 'map_url' | 'hours_note', label: string) { return <Field label={label}><input value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value || null })} /></Field>; }
  return <form className="option-form" onSubmit={e => { e.preventDefault(); void w.run(async () => { if (draft.url && !extractShare(draft.url).url) throw new Error('Please enter an http(s) link.'); await saveOption(itemId, draft, previous); await onSaved(); }); }}>
    {text('variant', 'Style / size / color')}{text('store', 'Store')}<Field label="Product link or share text"><input value={draft.url ?? ''} onChange={e => { const url = extractShare(e.target.value).url || e.target.value; setDraft({ ...draft, url: url || null, ...(extractShare(url).url ? detectStore(url) : {}) }); }} /></Field>
    <Field label="Price"><input type="number" inputMode="decimal" min="0" step="any" required value={Number.isNaN(draft.price) ? '' : draft.price} onChange={e => setDraft({ ...draft, price: e.target.value === '' ? NaN : Number(e.target.value) })} /></Field>
    <Field label="Currency"><select value={draft.currency} onChange={e => setDraft({ ...draft, currency: e.target.value as Currency })}><option>USD</option><option>CNY</option></select></Field>
    <Field label="Channel"><select value={draft.channel} onChange={e => setDraft({ ...draft, channel: e.target.value as Option['channel'] })}><option value="online">Online</option><option value="in_person">In person</option></select></Field>
    {draft.channel === 'in_person' && <>{text('address', 'Address')}{text('map_url', 'Map link')}{text('hours_note', 'Hours note')}</>}
    <Field label="Tax rate (%) — blank uses activity default"><input type="number" inputMode="decimal" min="0" max="30" step="any" value={draft.tax_rate ?? ''} onChange={e => setDraft({ ...draft, tax_rate: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
    <Field label="Store shipping per order"><input type="number" inputMode="decimal" min="0" step="any" value={draft.shipping_amount ?? ''} onChange={e => setDraft({ ...draft, shipping_amount: e.target.value === '' ? null : Number(e.target.value), shipping_currency: draft.shipping_currency ?? 'USD' })} /></Field><Field label="Shipping currency"><select value={draft.shipping_currency ?? 'USD'} onChange={e => setDraft({ ...draft, shipping_currency: e.target.value as Currency })}><option>USD</option><option>CNY</option></select></Field><p className="hint">International forwarding belongs in Activity settings.</p>
    <WritingControl busy={w.busy}><button disabled={w.busy}>Save option</button></WritingControl><button type="button" disabled={w.busy} onClick={onCancel}>Cancel</button>{w.error && <p role="alert">{w.error}</p>}
  </form>;
}
