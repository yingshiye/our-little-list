import { useRef, useState, type ReactNode } from 'react';
import { hasPrice } from '../lib/money';
import { emptyOption, saveItem, type OptionInput } from '../lib/shopping';
import { extractShare, formatStoreShipping, prefillStore, safeUrl, storeTitle } from '../lib/stores';
import type { Item, Option } from '../lib/types';
import { FocusError, Icon, useFeedback } from './Feedback';
import { QuickEditSheet } from './QuickEditSheet';
import {
  Field, OptionCostsFields, OptionLocationFields, StoreNameField,
  linkInputProps, optionFields, optionLink, readStorePrice, saveStoreOption, useWrite, validateOptionLink,
} from './ShoppingForms';

const titles = { name: 'Edit item name', price: 'Edit price', store: 'Edit store', link: 'Edit link', where: 'In person' };
type SheetField = keyof typeof titles;
type OpenSheet = { field: SheetField; trigger: HTMLButtonElement; option?: Option };

function Segments<Value extends string>({ label, choices, current, busy, onChange }: {
  label: string;
  choices: Record<Value, string>;
  current?: Value;
  busy?: boolean;
  onChange: (value: Value, trigger: HTMLButtonElement) => void;
}) {
  return <div className="quick-edit-segments" role="group" aria-label={label}>
    {(Object.keys(choices) as Value[]).map(value => <button key={value} type="button" disabled={busy}
      aria-pressed={current === value} onClick={event => onChange(value, event.currentTarget)}>{choices[value]}</button>)}
  </div>;
}

function ItemSheet({ sheet, item, history, busy, error, feedback, onClose, onName, onOption }: {
  sheet: OpenSheet;
  item: Item;
  history: readonly Option[];
  busy: boolean;
  error: string;
  feedback: ReactNode;
  onClose: () => void;
  onName: (name: string) => void;
  onOption: (patch: Partial<OptionInput>) => void;
}) {
  const { field, trigger, option } = sheet;
  const [name, setName] = useState(item.name);
  const [patch, setPatch] = useState<Partial<OptionInput>>({});
  const initial = option ? optionFields(option) : emptyOption();
  const draft = { ...initial, ...patch };
  const update = (changes: Partial<OptionInput>) => setPatch(current => ({ ...current, ...changes }));
  let fields: ReactNode;

  switch (field) {
    case 'name':
      fields = <Field label="Item name"><input required value={name} onChange={event => setName(event.target.value)} /></Field>;
      break;
    case 'price':
      fields = <>
        <Field label="Price"><input name="store-price" type="number" inputMode="decimal" min="0" step="any" required
          defaultValue={initial.price > 0 ? initial.price : ''} /></Field>
        <Segments label="Currency" choices={{ USD: 'USD', CNY: 'CNY' }} current={draft.currency} onChange={currency => update({ currency })} />
        <details className="disclosure quick-edit-costs" onInvalid={event => { event.currentTarget.open = true; }}>
          <summary>More: tax, shipping</summary>
          <div><OptionCostsFields draft={draft} history={history} update={update} /></div>
        </details>
      </>;
      break;
    case 'store':
      fields = <StoreNameField value={draft.store} history={history} onChange={store => update({ store: store || null })} />;
      break;
    case 'link':
      fields = <Field label="Product link or share text"><input {...linkInputProps} inputMode="url" value={draft.url ?? ''}
        onChange={event => update(optionLink(draft, event.target.value, !initial.store?.trim()))}
        onPaste={event => {
          const { url } = extractShare(event.clipboardData.getData('text'));
          if (!url) return;
          event.preventDefault();
          update(optionLink(draft, url, !initial.store?.trim()));
        }} /></Field>;
      break;
    case 'where':
      fields = <OptionLocationFields draft={draft} update={update} />;
      break;
  }

  return <QuickEditSheet title={titles[field]} trigger={trigger} busy={busy} error={error} feedback={feedback} onClose={onClose}
    onSubmit={form => {
      if (field === 'name') onName(name.trim());
      else onOption(field === 'price' ? { ...patch, price: readStorePrice(form) } : patch);
    }}>{fields}</QuickEditSheet>;
}

export function ItemQuickEdit({ item, chosen, first, history, refresh, afterHeading }: {
  item: Item;
  chosen?: Option;
  first?: Option;
  history: readonly Option[];
  refresh: () => Promise<void>;
  afterHeading?: ReactNode;
}) {
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const pendingOption = useRef<Option | undefined>(undefined);
  const write = useWrite();
  const notice = useFeedback();
  const pending = pendingOption.current;
  const option = (pending && (!chosen || chosen.id === pending.id) ? pending : chosen) ?? first;

  function open(field: SheetField, trigger: HTMLButtonElement, target = option) {
    write.clearError();
    notice.clear();
    setSheet({ field, trigger, option: target });
  }

  async function saveStore(patch: Partial<OptionInput>) {
    const previous = option;
    const draft = { ...(previous ? optionFields(previous) : emptyOption()), ...patch };
    if (sheet?.field === 'link') validateOptionLink(draft.url);
    const input = 'store' in patch && sheet?.field === 'store'
      ? prefillStore({ ...draft, channel: previous?.channel ?? null }, draft.store ?? '', history)
      : draft;
    const saved = await saveStoreOption(item.id, input, previous);
    // Keep the row ID if choosing it or refreshing fails after the write.
    pendingOption.current = saved;
    if (chosen?.id !== saved.id) await saveItem(item.id, { chosen_option_id: saved.id });
    await refresh();
    pendingOption.current = undefined;
    return saved;
  }

  function save(action: () => Promise<void>) {
    void write.run(async () => {
      await action();
      setSheet(null);
      notice.show();
    });
  }

  function changeWhere(channel: Option['channel'], trigger: HTMLButtonElement) {
    if (chosen?.channel === channel && !pendingOption.current) {
      if (channel === 'in_person') open('where', trigger);
      return;
    }
    notice.clear();
    void write.run(async () => {
      const saved = await saveStore({ channel });
      if (channel === 'in_person') open('where', trigger, saved);
      notice.show();
    });
  }

  function row(field: 'price' | 'store' | 'link', label: string, value: string) {
    return <button type="button" className="quick-edit-row" disabled={write.busy} aria-haspopup="dialog"
      onClick={event => open(field, event.currentTarget)}><span>{label}</span><span>{value}</span></button>;
  }

  return <>
    <div className="item-edit-heading">
      <h1>{item.name}</h1>
      <button type="button" aria-label="Edit item name" aria-haspopup="dialog" disabled={write.busy}
        onClick={event => open('name', event.currentTarget)}><Icon kind="edit" /></button>
    </div>
    {afterHeading}
    <section className="chosen-store-summary" aria-label={chosen ? 'Chosen store' : 'Store details'}>
      <h2>{chosen ? 'Chosen store' : option ? 'First store' : 'Store details'}</h2>
      {row('price', 'Price', option && hasPrice(option) ? formatStoreShipping(option.price, option.currency) : 'Add price')}
      {row('store', 'Store', option && (option.store?.trim() || safeUrl(option.url)) ? storeTitle(option) : 'Add store')}
      {row('link', 'Link', option?.url ?? 'Add link')}
      <div className="quick-edit-where">
        <span>Where</span>
        <Segments label="Where" choices={{ online: 'Online', in_person: 'In person' }} current={option?.channel}
          busy={write.busy} onChange={changeWhere} />
      </div>
      {!sheet && notice.feedback}
      {!sheet && write.error && <FocusError message={write.error} />}
    </section>
    {sheet && <ItemSheet sheet={sheet} item={item} history={history} busy={write.busy} error={write.error} feedback={notice.feedback}
      onClose={() => { write.clearError(); setSheet(null); }}
      onName={name => save(async () => {
        if (!name) throw new Error('Enter an item name.');
        await saveItem(item.id, { name });
        await refresh();
      })}
      onOption={patch => save(async () => { await saveStore(patch); })} />}
  </>;
}
