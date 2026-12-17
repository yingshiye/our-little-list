import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref, type RefObject } from 'react';
import { FocusError, useFeedback } from './Feedback';
import { priorities, statuses } from './ItemLabels';
import { WritingControl } from './MotionFeedback';
import { QuickEditSheet } from './QuickEditSheet';
import type { Budget, Currency, Item, List, Option } from '../lib/types';
import { shippingDraftPatch } from '../lib/money';
import { uploadPhoto } from '../lib/photos';
import { createList, deleteList, emptyOption, errorMessage, quickAdd, rollBackQuickAdd, saveBudget, saveErrorMessage, saveItem, saveList, saveOption, type OptionInput } from '../lib/shopping';
import { Segments } from './Segments';
import { useKeyboardInset } from './screen';
import { detectStore, extractShare, formatStoreShipping, latestStoreOption, prefillStore, storeNames } from '../lib/stores';
export function useWrite(formatError?: (error: unknown) => string | undefined) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const writing = useRef(false);
  async function run(action: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true); setError('');
    try { await action(); } catch (e) { setError(formatError?.(e) ?? saveErrorMessage(e)); } finally { writing.current = false; setBusy(false); }
  }
  return { busy, error, run, clearError: () => setError('') };
}
export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}</label>; }
export const linkInputProps = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };
export function Amount({ name, value, required = false, max }: { name: string; value?: number | null; required?: boolean; max?: number }) { return <input name={name} type="number" inputMode="decimal" min="0" max={max} step="any" defaultValue={value ?? ''} required={required} />; }
export function CurrencySelect({ name, value }: { name: string; value?: Currency | null }) { return <select name={name} defaultValue={value ?? 'USD'}><option>USD</option><option>CNY</option></select>; }
const num = (f: FormData, key: string) => Number(f.get(key));
// Browsers without CSS field-sizing grow the box as you type.
function fitTextarea(field: HTMLTextAreaElement) {
  field.style.height = 'auto';
  if (field.scrollHeight) field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
}
const nullableNum = (f: FormData, key: string) => f.get(key) === '' || f.get(key) === null ? null : num(f, key);
const str = (f: FormData, key: string) => String(f.get(key) ?? '').trim();
function revealConfirmation(node: HTMLDivElement | null) {
  const view = node?.ownerDocument.defaultView;
  if (!node || !view) return;
  const frame = view.requestAnimationFrame(() => {
    const composer = node.closest('.delete-item') && node.closest('.item-detail')
      ?.querySelector(':scope > .note-composer:not([hidden])');
    if (composer) {
      const viewport = view.visualViewport;
      const viewportBottom = viewport ? viewport.offsetTop + viewport.height : view.innerHeight;
      const clearBottom = Math.min(viewportBottom, composer.getBoundingClientRect().top) - 16;
      // The sticky composer can cover a box that already fits in the viewport.
      const overlap = Math.ceil(node.getBoundingClientRect().bottom - clearBottom);
      if (overlap > 0) {
        view.scrollBy({ top: overlap, behavior: 'instant' });
        return;
      }
    }
    node.scrollIntoView({ block: 'nearest' });
  });
  return () => view.cancelAnimationFrame(frame);
}
export function ConfirmDelete({ label, buttonLabel, busy, disabled, onDelete }: { label: string; buttonLabel?: string; busy: boolean; disabled?: boolean; onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const compact = label === 'photo';
  return confirm ? <div ref={revealConfirmation} className="confirmation" role="group" aria-label={`Confirm ${label}`}>
    <p>Delete {label}?{!compact && ' This cannot be undone.'}</p>
    <div className="confirmation-actions">
      <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Keep it</button>
      <button type="button" className="danger" aria-label="Confirm delete" disabled={busy || disabled} onClick={onDelete}>{compact ? 'Delete' : 'Confirm delete'}</button>
    </div>
  </div> : <button type="button" className="danger" aria-label={buttonLabel?.startsWith('Remove') ? `Remove ${label}` : `Delete ${label}`} disabled={busy || disabled} onClick={() => setConfirm(true)}>{buttonLabel ?? `Delete ${label}`}</button>;
}
export function ActivityForm({ list, activities, budget, userId, spaceId, defaultFx, showForwarding = false, onSaved, onDeleted }: { list?: List; activities: readonly List[]; budget?: Budget; userId: string; spaceId: string; defaultFx?: number; showForwarding?: boolean; onSaved: (id: string) => Promise<void>; onDeleted?: () => Promise<void> }) {
  const w = useWrite();
  const notice = useFeedback();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
    void w.run(async () => {
      notice.clear();
      const input = { name: str(f, 'name'), fx_cny_per_usd: num(f, 'fx'), default_tax_rate: num(f, 'tax') };
      if (!input.name || !(input.fx_cny_per_usd > 0)) throw new Error('Enter a name and an exchange rate greater than zero.');
      const normalized = input.name.toLowerCase();
      if (activities.some(activity => activity.id !== list?.id && activity.name.trim().toLowerCase() === normalized)) {
        throw new Error(`You already have an activity called "${input.name}". Pick a different name.`);
      }
      if (!list) { const created = await createList(userId, spaceId, input, num(f, 'budget')); await onSaved(created.id); }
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
  return <section className="activity-settings"><h1>{list ? 'Activity settings' : activities.length ? 'New activity' : 'Start your first activity'}</h1><form onSubmit={submit}>
    <Field label="Activity name"><input name="name" required placeholder="e.g. Black Friday 2026" defaultValue={list?.name ?? ''} /></Field>
    <Field label="My budget (USD)"><Amount name="budget" value={budget?.amount_usd} required /></Field>
    <Field label="Default tax rate (%)"><Amount name="tax" value={list?.default_tax_rate ?? 8} max={30} required /></Field>
    <Field label="1 USD = ? CNY"><input name="fx" type="number" inputMode="decimal" min="0" step="any" required defaultValue={list?.fx_cny_per_usd ?? defaultFx ?? ''} /></Field>
    <p className="hint">Enter the rate yourself, e.g. from your bank app. A slightly lower number keeps CNY items on the safe side.</p>
    {showForwarding && <fieldset><legend>Shipping from China</legend><Field label="Shipping amount"><Amount name="forwarding" value={budget?.forwarding_amount} /></Field><Field label="Shipping currency"><CurrencySelect name="forwardingCurrency" value={budget?.forwarding_currency} /></Field><label className="checkbox"><input type="checkbox" name="paid" defaultChecked={budget?.forwarding_paid} /> Already paid</label></fieldset>}
    <div className="activity-save">
      <WritingControl busy={w.busy}><button type="submit" className="primary" aria-disabled={w.busy} aria-description={w.busy ? 'Saving…' : undefined}>{list ? 'Save settings' : 'Create activity'}</button></WritingControl>
      {notice.feedback}
    </div>
  </form>{list?.created_by === userId && <ConfirmDelete label="activity" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteList(list.id); await onDeleted?.(); }); }} />}{w.error && <FocusError message={w.error} />}</section>;
}
// Only a pasted or typed address opens the details sheet; a name such as "St.Ives" stays a name.
function looksLikeLink(text: string) {
  return /https?:\/\/|^\s*www\.|^\s*[^\s/]+\.[a-z]{2,}\/\S*\s*$/i.test(text) && Boolean(extractShare(text).url);
}
export function QuickAdd({ listId, userId, refresh, onAdded }: { listId: string; userId: string; onAdded?: (id: string) => void; refresh: () => Promise<void> }) {
  const [url, setUrl] = useState(''), [price, setPrice] = useState(''), [currency, setCurrency] = useState<Currency>('USD'); const w = useWrite();
  const [details, setDetails] = useState(false), [title, setTitle] = useState('');
  const notice = useFeedback();
  const nameInput = useRef<HTMLInputElement>(null);
  const committed = useRef<{ id: string; needsRollback: boolean } | null>(null);
  const [file, setFile] = useState<File>();
  const photoInput = useRef<HTMLInputElement>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const dock = useRef<HTMLElement>(null);
  const locked = w.busy || Boolean(committed.current && !committed.current.needsRollback);
  // Keep the bar above the iOS keyboard.
  useKeyboardInset(dock);
  function link(text: string, typed = title) {
    const share = extractShare(text);
    setUrl(text);
    if (!share.url) return;
    setCurrency(detectStore(share.url).currency);
    if (!typed.trim() && share.name) setTitle(share.name);
  }
  function openDetails(shared = '') {
    w.clearError();
    notice.clear();
    const typed = nameInput.current?.value ?? '';
    setTitle(typed);
    if (shared) link(shared, typed);
    setDetails(true);
  }
  function reset() {
    if (photoInput.current) photoInput.current.value = '';
    setFile(undefined); setUrl(''); setPrice(''); setCurrency('USD'); setTitle('');
    setDetails(false);
  }
  function cancel() {
    const pending = committed.current;
    if (pending && !pending.needsRollback) {
      // The wish is already saved; only the list still needs reading.
      committed.current = null;
      void refresh().catch(() => {});
    }
    w.clearError();
    reset();
  }
  function save() {
    void w.run(async () => {
      notice.clear();
      const name = (details ? title : nameInput.current?.value ?? '').trim();
      if (!name) throw new Error('Enter an item name.');
      const productUrl = extractShare(url).url;
      if (url.trim() && !productUrl) throw new Error('Enter an http(s) product link.');
      if (committed.current?.needsRollback) {
        await rollBackQuickAdd(committed.current.id);
        committed.current = null;
      }
      // A retry after a failed refresh must only repeat the read.
      if (!committed.current) {
        const option = productUrl || price !== '' ? { ...emptyOption(), ...detectStore(productUrl), url: productUrl || null, price: price === '' ? 0 : Number(price), currency } : undefined;
        const item = await quickAdd(listId, userId, name, option);
        committed.current = { id: item.id, needsRollback: false };
        if (file) {
          try {
            await uploadPhoto({ ownerId: userId, itemId: item.id, file });
          } catch (error) {
            committed.current.needsRollback = true;
            try {
              await rollBackQuickAdd(item.id);
              committed.current = null;
            } catch (cleanupError) {
              throw new Error(`Could not upload the photo or undo the add. ${errorMessage(cleanupError)}`);
            }
            throw new Error(`Could not upload the photo. ${errorMessage(error)}`);
          }
        }
      }
      const { id } = committed.current;
      await refresh();
      committed.current = null;
      if (nameInput.current) nameInput.current.value = '';
      reset();
      onAdded?.(id);
      notice.show(`Added "${Array.from(name).slice(0, 30).join('')}"`);
    });
  }
  return <section ref={dock} className="quick-add" id="quick-add" aria-label="Add a wish" tabIndex={-1}>
    {notice.feedback}
    {!details && w.error && <FocusError message={w.error} />}
    <form className="quick-add-bar" onSubmit={event => {
      event.preventDefault();
      const field = nameInput.current;
      if (field && looksLikeLink(field.value)) {
        const shared = field.value;
        field.value = '';
        openDetails(shared);
      } else save();
    }}>
      <button ref={detailsButton} type="button" className="quick-add-more" aria-label="Add with details" disabled={w.busy} onClick={() => openDetails()}>+</button>
      <input name="wish-name" ref={nameInput} aria-label="Wish name" placeholder="Name or link" autoComplete="off" required disabled={locked}
        onPaste={event => {
          const text = event.clipboardData.getData('text');
          if (!looksLikeLink(text)) return;
          event.preventDefault();
          openDetails(text);
        }} />
      <WritingControl busy={w.busy}><button type="submit" className="primary" disabled={w.busy} aria-description={w.busy ? 'Adding…' : undefined}>Add</button></WritingControl>
    </form>
    {details && <QuickEditSheet title="Add a wish" saveLabel="Add wish" trigger={detailsButton} initialFocus='[name="wish-title"]'
      busy={w.busy} error={w.error} onClose={cancel} onSubmit={save}>
      <Field label="Product link or share text (optional)"><input {...linkInputProps} value={url} disabled={locked} onChange={e => link(e.target.value)} /></Field>
      <Field label="Name"><input name="wish-title" value={title} required disabled={locked} onChange={e => setTitle(e.target.value)} /></Field>
      <div className="form-row">
        <Field label="Price (optional)"><input type="number" inputMode="decimal" min="0" step="any" value={price} disabled={locked} onChange={e => setPrice(e.target.value)} /></Field>
        <Field label="Currency"><select value={currency} disabled={locked} onChange={e => setCurrency(e.target.value as Currency)}><option>USD</option><option>CNY</option></select></Field>
      </div>
      <p className="hint">A link without a price starts at 0. Add its price in the details.</p>
      <div className="photo-pick">
        <input ref={photoInput} hidden type="file" accept="image/*" disabled={locked} onChange={e => setFile(e.currentTarget.files?.[0])} />
        <button type="button" disabled={locked} onClick={() => photoInput.current?.click()}>{file ? 'Change photo' : 'Add photo (optional)'}</button>
        {file && <span className="hint photo-name">{file.name}</span>}
      </div>
    </QuickEditSheet>}
  </section>;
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

const choiceFields = { priority: { label: 'Priority', labels: priorities }, status: { label: 'Status', labels: statuses } } as const;

/** Priority or status of a wish, saved on tap. */
export function ItemChoice({ item, field, refresh }: { item: Item; field: keyof typeof choiceFields; refresh: () => Promise<void> }) {
  const notice = useFeedback();
  const w = useWrite();
  const [selected, setSelected] = useState<string>(item[field]);
  const { label, labels } = choiceFields[field];
  function pick(value: string) {
    // A tap during a write would be dropped, so leave the selection where it is.
    if (w.busy) return;
    const previous = selected;
    setSelected(value);
    notice.clear();
    void w.run(async () => {
      try { await saveItem(item.id, { [field]: value }); } catch (error) { setSelected(previous); throw error; }
      await refresh(); notice.show();
    });
  }
  return <div className="wish-choice">
    <RadioPills<string> label={label} name={field} labels={labels} selected={selected} onChange={pick} />
    {notice.feedback}{w.error && <FocusError message={w.error} />}
  </div>;
}

/**
 * Quantity saves by itself. Only one write runs at a time, and taps made during it are written
 * afterwards, so quick taps on a weak connection are not dropped.
 */
export function QuantityField({ item, refresh }: { item: Item; refresh: () => Promise<void> }) {
  const notice = useFeedback();
  const [value, setValue] = useState(String(item.quantity));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const draft = useRef(value);
  const wanted = useRef(item.quantity);
  const saved = useRef(item.quantity);
  // After a failed write the stored value is unknown, so the next one is sent even if unchanged.
  const unsure = useRef(false);
  const writing = useRef(false);

  function show(next: string) {
    draft.current = next;
    setValue(next);
  }

  async function flush() {
    if (writing.current) return;
    writing.current = true;
    setSaving(true); setError(''); notice.clear();
    let stored = false;
    try {
      while (unsure.current || wanted.current !== saved.current) {
        stored = false;
        while (unsure.current || wanted.current !== saved.current) {
          const next = wanted.current;
          await saveItem(item.id, { quantity: next });
          saved.current = next;
          unsure.current = false;
        }
        stored = true;
        await refresh();
      }
      notice.show();
    } catch (failure) {
      // Nothing is retried until the next change. A write that threw may still have reached the server.
      unsure.current = !stored;
      wanted.current = saved.current;
      show(String(saved.current));
      setError(`${stored ? 'Quantity saved, but could not refresh the wish.' : 'Quantity not saved.'} ${saveErrorMessage(failure)}`);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  function commit() {
    const next = Number(draft.current);
    if (!Number.isInteger(next) || next < 1) {
      show(String(wanted.current));
      return;
    }
    if (next === wanted.current && !unsure.current) return;
    wanted.current = next;
    void flush();
  }

  function step(delta: number) {
    const current = Math.trunc(Number(draft.current));
    show(String(current >= 1 ? Math.max(1, current + delta) : 1));
    commit();
  }

  // A typed number is still saved when the page is left without leaving the field.
  const latestCommit = useRef(commit);
  latestCommit.current = commit;
  useEffect(() => () => latestCommit.current(), []);

  return <div className="field wish-quantity">
    <span>Quantity</span>
    <div className="quantity-stepper" role="group" aria-label="Quantity">
      <button type="button" aria-label="Decrease quantity" onClick={() => step(-1)}>{'−'}</button>
      <input name="quantity" aria-label="Quantity" type="number" inputMode="numeric" min="1" step="1" value={value}
        onChange={event => show(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') commit(); }} />
      <button type="button" aria-label="Increase quantity" onClick={() => step(1)}>+</button>
    </div>
    {saving && <p role="status" className="hint">Saving{'…'}</p>}
    {notice.feedback}{error && <FocusError message={error} />}
  </div>;
}

export function NotesField({ item, refresh }: { item: Item; refresh: () => Promise<void> }) {
  const notice = useFeedback();
  const w = useWrite();
  const [draft, setDraft] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { w.clearError(); setDraft(null); };
  return <div className="wish-notes">
    <button type="button" ref={trigger} className="notes-row" aria-haspopup="dialog"
      onClick={() => { notice.clear(); setDraft(item.notes ?? ''); }}>
      <span>Notes</span><span className="overview-notes">{item.notes || 'Add notes'}</span>
    </button>
    {notice.feedback}
    {draft !== null && <QuickEditSheet title="Edit notes" trigger={trigger} busy={w.busy} error={w.error} onClose={close}
      onSubmit={() => { void w.run(async () => {
        await saveItem(item.id, { notes: draft.trim() || null }); await refresh(); setDraft(null); notice.show();
      }); }}>
      <Field label="Notes"><textarea rows={3} className="auto-grow" value={draft}
        onChange={event => { setDraft(event.target.value); fitTextarea(event.currentTarget); }} /></Field>
    </QuickEditSheet>}
  </div>;
}
export function optionFields(option: Option): OptionInput {
  const { id: _id, item_id: _itemId, created_at: _createdAt, price_checked_at: _checkedAt, ...input } = option;
  return input;
}

export function optionLink(draft: Pick<OptionInput, 'store' | 'currency'>, value: string, autoStore: boolean) {
  const { url } = extractShare(value);
  const next = { store: draft.store, currency: draft.currency, url: value || null };
  if (!url) return next;
  const detected = detectStore(url);
  return { ...next, currency: detected.currency, store: autoStore ? detected.store || null : draft.store };
}

export function validateOptionLink(url: string | null) {
  if (url?.trim() && !extractShare(url).url) throw new Error('Enter an http(s) link.');
}

export function readStorePrice(form: HTMLFormElement) {
  return form.querySelector<HTMLInputElement>('input[name="store-price"]')?.valueAsNumber ?? NaN;
}

export function saveStoreOption(itemId: string, input: Omit<OptionInput, 'channel'> & { channel: Option['channel'] | null }, previous?: Option) {
  if (!Number.isFinite(input.price) || input.price < 0) throw new Error('Enter a price of 0 or more.');
  return saveOption(itemId, {
    ...input,
    channel: input.channel ?? 'online',
    // Shipping is always in the product's currency.
    shipping_currency: input.shipping_amount == null ? null : input.currency,
  }, previous);
}

export function StoreNameField({ value, history, onChange, onSelect = onChange, onBlur }: {
  value: string | null;
  history: readonly Option[];
  onChange: (value: string) => void;
  onSelect?: (value: string) => void;
  onBlur?: () => void;
}) {
  const query = value?.trim().toLowerCase() ?? '';
  const suggestions = storeNames(history).filter(name => name.toLowerCase().includes(query) && name.trim().toLowerCase() !== query).slice(0, 6);
  return <div className="store-name-field">
    <Field label="Store"><input name="store-name" autoComplete="off" value={value ?? ''} onChange={e => onChange(e.target.value)} onBlur={onBlur} /></Field>
    {suggestions.length > 0 && <div className="form-pills store-suggestions" role="group" aria-label="Previously used stores">
      {suggestions.map(name => <button key={name} type="button" onClick={() => onSelect(name)}>{name}</button>)}
    </div>}
  </div>;
}

export function OptionLocationFields({ draft, update }: {
  draft: Pick<OptionInput, 'address' | 'map_url' | 'hours_note'>;
  update: (patch: Partial<OptionInput>) => void;
}) {
  return <>
    <Field label="Address"><input value={draft.address ?? ''} onChange={e => update({ address: e.target.value || null })} /></Field>
    <Field label="Map link"><input {...linkInputProps} inputMode="url" value={draft.map_url ?? ''} onChange={e => update({ map_url: e.target.value || null })} /></Field>
    <Field label="Hours note"><input value={draft.hours_note ?? ''} onChange={e => update({ hours_note: e.target.value || null })} /></Field>
  </>;
}

export function OptionCostsFields({ draft, history, update }: {
  draft: Pick<OptionInput, 'tax_rate' | 'shipping_amount' | 'currency'> & { channel?: Option['channel'] | null };
  history: readonly Option[];
  update: (patch: Partial<OptionInput>) => void;
}) {
  const lastTax = latestStoreOption(history, option => option.tax_rate != null)?.tax_rate;
  const lastShipping = latestStoreOption(history, option => option.shipping_amount != null && option.currency === draft.currency);
  const taxLabel = 'Tax rate (%) — blank uses activity default';
  function stepTax(delta: number) {
    // Round away float noise such as 8.1 + 1 = 9.100000000000001.
    update({ tax_rate: Math.round(Math.min(30, Math.max(0, (draft.tax_rate ?? 0) + delta)) * 1000) / 1000 });
  }
  return <>
    <div className="field">
      <span>{taxLabel}</span>
      <div className="input-with-pills">
      <div className="quantity-stepper tax-stepper" role="group" aria-label="Tax rate">
        <button type="button" aria-label="Decrease tax rate" onClick={() => stepTax(-1)}>−</button>
        <input type="number" aria-label={taxLabel} inputMode="decimal" min="0" max="30" step="any" value={draft.tax_rate ?? ''} onChange={e => update({ tax_rate: e.target.value === '' ? null : Number(e.target.value) })} />
        <button type="button" aria-label="Increase tax rate" onClick={() => stepTax(1)}>+</button>
      </div>
      <div className="form-pills" role="group" aria-label="Tax rate shortcuts">
        <button type="button" onClick={() => update({ tax_rate: 0 })}>0%</button>
        {lastTax != null && lastTax !== 0 && <button type="button" onClick={() => update({ tax_rate: lastTax })}>{lastTax}%</button>}
      </div>
      </div>
    </div>
    {draft.channel !== 'in_person' && <>
      <div className="field">
        <span>Store shipping per order</span>
        <div className="input-with-pills">
          <input aria-label="Store shipping per order" type="number" inputMode="decimal" min="0" step="any" value={draft.shipping_amount ?? ''} onChange={e => update({ shipping_amount: e.target.value === '' ? null : Number(e.target.value) })} />
          <div className="form-pills" role="group" aria-label="Store shipping shortcuts">
            <button type="button" onClick={() => update({ shipping_amount: 0 })}>Free</button>
            {lastShipping?.shipping_amount != null && lastShipping.shipping_amount !== 0 && <button type="button"
              onClick={() => update({ shipping_amount: lastShipping.shipping_amount })}>
              {formatStoreShipping(lastShipping.shipping_amount, draft.currency)}
            </button>}
          </div>
        </div>
      </div>
      <p className="hint">Set shipping from China in activity settings.</p>
    </>}
  </>;
}

export function OptionForm({ itemId, previous, history, fx, onSaved, onCancel, onDelete, ref, sheet }: {
  itemId: string; history: readonly Option[]; fx: number; onSaved: (saved: Option) => Promise<void>;
  onCancel: () => void; onDelete?: () => Promise<void>; ref?: Ref<HTMLFormElement>;
} & (
  | { previous?: undefined; sheet?: undefined }
  | { previous: Option; sheet: { trigger: RefObject<HTMLButtonElement | null>; focusPrice: boolean } }
)) {
  const stored = useRef(previous);
  const pendingStore = useRef(false);
  const [autoStore, setAutoStore] = useState(!previous?.store?.trim());
  const [draft, setDraft] = useState<Omit<OptionInput, 'channel'> & {
    channel: Option['channel'] | null; shippingBasis?: Pick<OptionInput, 'currency' | 'shipping_amount'>;
  }>(() =>
    previous ? optionFields(previous) : { ...emptyOption(), channel: null },
  );
  const w = useWrite();
  function update(patch: Partial<OptionInput>) {
    setDraft(current => ({ ...current, ...shippingDraftPatch(current, patch, fx) }));
  }
  function editStore(store: string) {
    setAutoStore(!store.trim());
    pendingStore.current = true;
    setDraft(current => ({ ...current, store: store || null }));
  }
  function chooseStore(store: string) {
    setAutoStore(false);
    pendingStore.current = false;
    setDraft(current => prefillStore({ ...current, store }, store, history));
  }
  function completeStore() {
    if (!pendingStore.current) return draft;
    pendingStore.current = false;
    const input = prefillStore(draft, draft.store ?? '', history);
    setDraft(input);
    return input;
  }
  const moreFields = <>
    <Field label="Style / size / color"><input value={draft.variant ?? ''} onChange={e => update({ variant: e.target.value || null })} /></Field>
    <OptionCostsFields draft={draft} history={history} update={update} />
  </>;
  function submit(form: HTMLFormElement) {
    void w.run(async () => {
      const { shippingBasis: _basis, ...input } = completeStore();
      validateOptionLink(input.url);
      const saved = await saveStoreOption(itemId, { ...input, price: readStorePrice(form) }, stored.current);
      stored.current = saved;
      await onSaved(saved);
    });
  }
  const inPerson = draft.channel === 'in_person';
  const storeField = <StoreNameField value={draft.store} history={history} onChange={editStore} onSelect={chooseStore} onBlur={completeStore} />;
  const linkField = <Field label="Product link or share text"><input {...linkInputProps} inputMode="url" value={draft.url ?? ''} onChange={e => {
    const value = e.target.value;
    setDraft(current => ({ ...current, ...shippingDraftPatch(current, optionLink(current, value, autoStore), fx) }));
  }} /></Field>;
  const fields = <>
    <Segments label="Where" choices={{ online: 'Online', in_person: 'In person' }} current={draft.channel ?? 'online'}
      onChange={channel => update({ channel })} />
    {/* Online starts with the link because pasting one fills in the store name. */}
    {!inPerson && linkField}
    {storeField}
    {inPerson && <OptionLocationFields draft={draft} update={update} />}
    {/* A link already entered stays visible, so it is never saved or rejected out of sight. */}
    {inPerson && draft.url && linkField}
    <div className="form-row">
      <Field label="Price"><input name="store-price" type="number" inputMode="decimal" min="0" step="any" required defaultValue={previous?.price ? previous.price : ''} /></Field>
      <Field label="Currency"><select value={draft.currency} onChange={e => update({ currency: e.target.value as Currency })}><option>USD</option><option>CNY</option></select></Field>
    </div>
  </>;
  if (sheet) return <QuickEditSheet title="Edit store" trigger={sheet.trigger}
    initialFocus={sheet.focusPrice ? '[name="store-price"]' : undefined}
    busy={w.busy} error={w.error} onClose={onCancel} onSubmit={submit}>
    {fields}
    <details className="disclosure quick-edit-costs" onInvalid={e => { e.currentTarget.open = true; }}>
      <summary>{inPerson ? 'More: style, tax' : 'More: style, tax, shipping'}</summary>
      <div>{moreFields}</div>
    </details>
    {onDelete && <div className="remove-store">
      <ConfirmDelete label="store" buttonLabel="Remove store" busy={w.busy} onDelete={() => { void w.run(onDelete); }} />
    </div>}
  </QuickEditSheet>;

  return <form ref={ref} className="option-form" onSubmit={e => { e.preventDefault(); submit(e.currentTarget); }}>
    {fields}
    <details className="disclosure option-more" onInvalid={e => { e.currentTarget.open = true; }}>
      <summary>More options</summary>
      <div>{moreFields}</div>
    </details>
    <div className="actions">
      <WritingControl busy={w.busy}><button type="submit" disabled={w.busy} aria-disabled={w.busy}>Save store</button></WritingControl>
      <button type="button" disabled={w.busy} onClick={onCancel}>Cancel</button>
    </div>
    {w.error && <FocusError message={w.error} />}
  </form>;
}
