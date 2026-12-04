import { useRef, useState, type ReactNode, type Ref } from 'react';
import { hasPrice, shippingDraftPatch } from '../lib/money';
import { emptyOption, saveItem, type OptionInput } from '../lib/shopping';
import { formatStoreShipping, safeUrl, storeTitle } from '../lib/stores';
import type { Item, Option } from '../lib/types';
import { FocusError, Icon, useFeedback } from './Feedback';
import { QuickEditSheet } from './QuickEditSheet';
import { Field, OptionCostsFields, optionFields, readStorePrice, saveStoreOption, useWrite } from './ShoppingForms';
import { Segments } from './Segments';

const titles = { name: 'Edit item name', price: 'Edit price' };
type SheetField = keyof typeof titles;
type OpenSheet = { field: SheetField; trigger: HTMLButtonElement; option?: Option };

function ItemSheet({ sheet, item, history, fx, busy, error, feedback, onClose, onName, onOption }: {
  sheet: OpenSheet;
  item: Item;
  history: readonly Option[];
  fx: number;
  busy: boolean;
  error: string;
  feedback: ReactNode;
  onClose: () => void;
  onName: (name: string) => void;
  onOption: (patch: Partial<OptionInput>) => void;
}) {
  const { field, trigger, option } = sheet;
  const [name, setName] = useState(item.name);
  const [changes, setChanges] = useState<Partial<OptionInput> & { shippingBasis?: Pick<OptionInput, 'currency' | 'shipping_amount'> }>({});
  const { shippingBasis: _basis, ...patch } = changes;
  const initial = option ? optionFields(option) : emptyOption();
  const draft = { ...initial, ...patch };
  const update = (patch: Partial<OptionInput>) => setChanges(current => ({
    ...current, ...shippingDraftPatch({ ...initial, ...current }, patch, fx),
  }));
  const fields = field === 'name'
    ? <Field label="Item name"><input required value={name} onChange={event => setName(event.target.value)} /></Field>
    : <>
      <Field label="Price"><input name="store-price" type="number" inputMode="decimal" min="0" step="any" required
        defaultValue={initial.price > 0 ? initial.price : ''} /></Field>
      <Segments label="Currency" choices={{ USD: 'USD', CNY: 'CNY' }} current={draft.currency} onChange={currency => update({ currency })} />
      <details className="disclosure quick-edit-costs" onInvalid={event => { event.currentTarget.open = true; }}>
        <summary>{draft.channel === 'in_person' ? 'More: tax' : 'More: tax, shipping'}</summary>
        <div><OptionCostsFields draft={draft} history={history} update={update} /></div>
      </details>
    </>;

  return <QuickEditSheet title={titles[field]} trigger={trigger} busy={busy} error={error} feedback={feedback} onClose={onClose}
    onSubmit={form => {
      if (field === 'name') onName(name.trim());
      else onOption(field === 'price' ? { ...patch, price: readStorePrice(form) } : patch);
    }}>{fields}</QuickEditSheet>;
}

export function ItemQuickEdit({ item, chosen, first, history, fx, refresh, afterHeading, nested, beforeStores, storeDetails, storeTrigger, onStore }: {
  item: Item;
  chosen?: Option;
  first?: Option;
  history: readonly Option[];
  fx: number;
  refresh: () => Promise<void>;
  afterHeading?: ReactNode;
  /** The page already has a title above, as in the Together chat. */
  nested?: boolean;
  beforeStores?: ReactNode;
  storeDetails?: ReactNode;
  storeTrigger?: Ref<HTMLButtonElement>;
  onStore: (option: Option | undefined, trigger: HTMLButtonElement) => void;
}) {
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const pendingOption = useRef<Option | undefined>(undefined);
  const write = useWrite();
  const notice = useFeedback();
  const pending = pendingOption.current;
  const option = (pending && (!chosen || chosen.id === pending.id) ? pending : chosen) ?? first;
  const Heading = nested ? 'h2' : 'h1';

  function open(field: SheetField, trigger: HTMLButtonElement) {
    write.clearError();
    notice.clear();
    setSheet({ field, trigger, option });
  }

  async function saveStore(patch: Partial<OptionInput>) {
    const previous = option;
    const saved = await saveStoreOption(item.id, { ...(previous ? optionFields(previous) : emptyOption()), ...patch }, previous);
    // Keep the row ID if choosing it or refreshing fails after the write.
    pendingOption.current = saved;
    if (chosen?.id !== saved.id) await saveItem(item.id, { chosen_option_id: saved.id });
    await refresh();
    pendingOption.current = undefined;
  }

  function save(action: () => Promise<void>) {
    void write.run(async () => {
      await action();
      setSheet(null);
      notice.show();
    });
  }

  return <>
    <div className="wish-head">
      <div className="item-edit-heading">
        <Heading>{item.name}</Heading>
        <button type="button" aria-label="Edit item name" aria-haspopup="dialog" disabled={write.busy}
          onClick={event => open('name', event.currentTarget)}><Icon kind="edit" /></button>
      </div>
      {afterHeading}
    </div>
    {beforeStores}
    <section className="chosen-store-summary" aria-label={chosen ? 'Chosen store' : 'Store details'}>
      <h2>{chosen ? 'Buying from' : option ? 'First store' : 'Store details'}</h2>
      <button type="button" className="quick-edit-row price-row" disabled={write.busy} aria-haspopup="dialog"
        onClick={event => open('price', event.currentTarget)}>
        <span>Price</span><span>{option && hasPrice(option) ? formatStoreShipping(option.price, option.currency) : 'Add price'}</span>
      </button>
      <button type="button" className="quick-edit-row store-edit-row" ref={storeTrigger} disabled={write.busy} aria-haspopup="dialog"
        onClick={event => onStore(option, event.currentTarget)}>
        <span>Store</span><span>{option && (option.store?.trim() || safeUrl(option.url)) ? storeTitle(option) : 'Add store'}</span>
      </button>
      {storeDetails}
      {!sheet && notice.feedback}
      {!sheet && write.error && <FocusError message={write.error} />}
    </section>
    {sheet && <ItemSheet sheet={sheet} item={item} history={history} fx={fx} busy={write.busy} error={write.error} feedback={notice.feedback}
      onClose={() => { write.clearError(); setSheet(null); }}
      onName={name => save(async () => {
        if (!name) throw new Error('Enter an item name.');
        await saveItem(item.id, { name });
        await refresh();
      })}
      onOption={patch => save(() => saveStore(patch))} />}
  </>;
}
