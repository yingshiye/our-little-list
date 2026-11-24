import { expect, it, vi } from 'vitest';
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
type HookScope = {
  state: unknown[];
  refs: { current: unknown }[];
  effects: { run: () => unknown; deps?: readonly unknown[] }[];
};
const hooks = vi.hoisted(() => ({
  scope: undefined as HookScope | undefined,
  stateIndex: 0,
  refIndex: 0,
  saveOption: vi.fn(),
  uploadPhoto: vi.fn(),
  replacePhoto: vi.fn(),
}));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState(initial: unknown) {
      if (!hooks.scope) return actual.useState(initial);
      const { state } = hooks.scope;
      const index = hooks.stateIndex++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], (value: unknown) => {
        state[index] = typeof value === 'function' ? value(state[index]) : value;
      }];
    },
    useRef(initial: unknown) {
      if (!hooks.scope) return actual.useRef(initial);
      return hooks.scope.refs[hooks.refIndex++] ??= { current: initial };
    },
    useEffect(run: () => void | (() => void), deps?: readonly unknown[]) {
      if (!hooks.scope) return actual.useEffect(run, deps);
      hooks.scope.effects.push({ run, deps });
    },
  };
});
vi.mock('react-router-dom', async importOriginal => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useLocation: () => hooks.scope ? { pathname: '/items/i', key: 'test', hash: '', state: null } : actual.useLocation(),
  };
});
vi.mock('../lib/shopping', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/shopping')>(),
  saveOption: hooks.saveOption,
}));
vi.mock('motion/react', async importOriginal => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    motion: new Proxy(actual.motion, {
      get(target, property, receiver) {
        if (property === 'article') return ({ children, className }: import('react').ComponentProps<'article'>) => <article className={className}>{children}</article>;
        return Reflect.get(target, property, receiver);
      },
    }),
  };
});
vi.mock('../lib/photos', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/photos')>(),
  uploadPhoto: hooks.uploadPhoto,
  replacePhoto: hooks.replacePhoto,
}));
vi.mock('../lib/supabase', () => ({ supabase: null }));
import { BudgetPanel } from './Notebook';
import { ItemDetail } from './ItemDetail';
import { PhotoGallery, PhotoSaveFeedback } from './Photos';
import { ItemQuickEdit } from './ItemQuickEdit';
import { QuickEditSheet } from './QuickEditSheet';
import { ActivityForm, OptionForm, StoreNameField } from './ShoppingForms';
import type { Budget, Item, List, Option } from '../lib/types';
const list = { id: 'l', name: 'Black Friday', fx_cny_per_usd: 7.2, default_tax_rate: 8, created_by: 'a' } as List;
const item = { id: 'i', list_id: 'l', owner_id: 'a', name: 'Coat', priority: 'want', quantity: 2, status: 'ordered', chosen_option_id: 'o', coupon_code: 'SALE', deadline: '2026-11-27', notes: 'Warm lining', actual_amount: 360, actual_currency: 'CNY' } as Item;
const option = { id: 'o', item_id: 'i', variant: 'Blue', store: 'Taobao', price: 720, currency: 'CNY', channel: 'in_person', address: '123 Main St', map_url: 'https://example.com/map', hours_note: '9–5', url: 'https://m.tb.cn/example', tax_rate: null, shipping_amount: 72, shipping_currency: 'CNY', price_checked_at: '2020-01-01T00:00:00Z' } as Option;
const renderDetail = (owner: boolean, opts = [option], wish = item) => renderToString(<MemoryRouter><ItemDetail item={wish} list={list} options={opts} owner={owner} refresh={async () => {}} onDeleted={async () => {}} /></MemoryRouter>).replace(/<!--.*?-->/g, '');
it('renders partner details with no editing controls or forms', () => {
  const html = renderDetail(false);
  for (const tag of ['<input', '<textarea', '<select', '<button', '<form']) expect(html).not.toContain(tag);
  for (const text of ['Warm lining', 'CNY 360.00', 'Blue', 'Taobao', '123 Main St', '9–5', 'Chosen', 'Price may have changed', 'Open product link']) expect(html).toContain(text);
  for (const text of ['Coupon code', 'SALE', 'Deadline', '2026-11-27', 'Lowest']) expect(html).not.toContain(text);
});
it('renders owner quick edits, full editing controls, and inline deletion entry points', () => { const html = renderDetail(true); for (const text of ['Edit item name', 'Chosen store', 'Save item', 'Chosen ✓', 'Edit', 'Add a store', 'Delete item', 'Remove']) expect(html).toContain(text); });

it.each([option.id, null])('omits duplicate card details only for the summarized store (chosen: %s)', chosenId => {
  const other = { ...option, id: 'other', store: 'Another Store', currency: 'USD' as const, channel: 'online' as const };
  const stores = chosenId ? [other, option] : [option, other];
  const html = renderDetail(true, stores, { ...item, chosen_option_id: chosenId });
  const cards = html.match(/<article class="option-card">.*?<\/article>/g) ?? [];
  expect(html).toMatch(/aria-pressed="true">In person<\/button>/);
  const summarized = cards.find(card => card.includes('<h3>Taobao</h3>'));
  const complete = cards.find(card => card.includes('<h3>Another Store</h3>'));
  for (const text of ['¥720.00', 'In person', 'Open product link']) expect(summarized).not.toContain(text);
  for (const text of ['$210.00 total for 2', 'Blue', '123 Main St', '9–5', 'Open map', 'shipping / order', 'Price checked', 'Price may have changed', 'Edit', 'Remove']) {
    expect(summarized).toContain(text);
  }
  expect(summarized).toContain(chosenId ? 'Chosen ✓' : 'Choose this');
  for (const text of ['$720.00 · ', 'Online', 'Open product link']) expect(complete).toContain(text);
});

function hookScope(): HookScope {
  return { state: [], refs: [], effects: [] };
}

function renderWithHooks(scope: HookScope, render: () => ReactNode) {
  hooks.scope = scope;
  hooks.stateIndex = hooks.refIndex = 0;
  scope.effects = [];
  try {
    return render();
  } finally {
    hooks.scope = undefined;
  }
}

function find(tree: ReactNode, match: (type: unknown, props: Record<string, unknown>) => boolean): Record<string, unknown> | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue;
    if (match(child.type, child.props)) return child.props;
    const nested = find(child.props.children as ReactNode, match);
    if (nested) return nested;
  }
}

it('adds one store on a double submit, closes the form, and opens a blank form next time', async () => {
  const saved = { ...option, id: 'new-store', price: 45 };
  let finishSave!: (value: Option) => void;
  hooks.saveOption.mockReset().mockReturnValue(new Promise<Option>(resolve => { finishSave = resolve; }));
  const options = [option];
  let finishRefresh!: () => void;
  const refresh = vi.fn(async () => {
    await new Promise<void>(resolve => { finishRefresh = resolve; });
    options.push(saved);
  });
  const detailScope = hookScope();
  const detail = () => renderWithHooks(detailScope, () => ItemDetail({
    item, list, options, owner: true, refresh, onDeleted: async () => {},
  }));
  const addButton = () => find(detail(), (type, props) => type === 'button' && props.children === 'Add a store')!;
  const addForm = () => find(detail(), type => type === OptionForm) as ComponentProps<typeof OptionForm> | undefined;
  (addButton().onClick as () => void)();
  expect(addButton().disabled).toBe(true);

  const formScope = hookScope();
  const renderForm = (scope = formScope) => renderWithHooks(scope, () => OptionForm(addFormProps));
  let addFormProps = addForm()!;
  const store = (tree: ReactNode) => StoreNameField(find(tree, type => type === StoreNameField) as ComponentProps<typeof StoreNameField>);
  const price = (tree: ReactNode) => find(tree, (_type, props) => props.name === 'store-price')!;
  const details = find(renderForm(), type => type === 'details')!;
  expect(details.open).toBeFalsy();
  expect(find(details.children as ReactNode, type => type === 'summary')?.children).toBe('More options');
  const advanced = renderToString(<>{details.children as ReactNode}</>);
  for (const field of ['Style / size / color', 'Currency', 'Channel', 'Tax rate', 'Store shipping', 'Shipping currency']) {
    expect(advanced).toContain(field);
  }

  const chip = find(store(renderForm()), (type, props) => type === 'button' && props.children === 'Taobao')!;
  (chip.onClick as () => void)();
  expect(find(store(renderForm()), type => type === 'input')?.value).toBe('Taobao');
  const submit = find(renderForm(), type => type === 'form')!.onSubmit as (event: unknown) => void;
  const event = { preventDefault: vi.fn(), currentTarget: { querySelector: () => ({ valueAsNumber: 45 }) } };
  submit(event);
  submit(event);
  expect(find(renderForm(), (type, props) => type === 'button' && props.type === 'submit')?.disabled).toBe(true);
  expect(hooks.saveOption).toHaveBeenCalledExactlyOnceWith(item.id, expect.objectContaining({ store: 'Taobao', price: 45 }), undefined);

  finishSave(saved);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(addForm()).toBeDefined();
  submit(event);
  expect(hooks.saveOption).toHaveBeenCalledOnce();
  finishRefresh();
  await vi.waitFor(() => expect(addForm()).toBeUndefined());
  const card = find(detail(), (_type, props) => props.className === 'option-card' && props.tabIndex === -1)!;
  expect(renderToString(<>{card.children as ReactNode}</>)).toContain('Store added');
  const scrollIntoView = vi.fn();
  Object.assign(card.ref as object, { current: { scrollIntoView, focus: vi.fn() } });
  detailScope.effects.find(effect => effect.deps?.[0] === saved.id)!.run();
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start' });

  (addButton().onClick as () => void)();
  addFormProps = addForm()!;
  const reopened = renderForm(hookScope());
  expect(find(store(reopened), type => type === 'input')?.value).toBe('');
  expect(price(reopened).defaultValue).toBe('');
});

it('opens the full store form in a sheet and closes it after saving and refreshing', async () => {
  const saved = { ...option, price: 50 };
  hooks.saveOption.mockReset().mockResolvedValue(saved);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const detailScope = hookScope();
  const detail = () => renderWithHooks(detailScope, () => ItemDetail({
    item, list, options: [option], owner: true, refresh, onDeleted: async () => {},
  }));
  const edit = find(detail(), (type, props) => type === 'button' && props.children === 'Edit')!;
  expect(edit['aria-haspopup']).toBe('dialog');
  (edit.onClick as () => void)();
  const editForm = () => find(detail(), type => type === OptionForm) as ComponentProps<typeof OptionForm> | undefined;
  const props = editForm()!;
  const form = renderWithHooks(hookScope(), () => OptionForm(props));
  const sheet = find(form, type => type === QuickEditSheet) as ComponentProps<typeof QuickEditSheet>;
  expect(sheet.title).toBe('Edit store');
  expect(sheet.trigger).toBe(find(detail(), (type, props) => type === 'button' && props.children === 'Edit')?.ref);
  const html = renderToString(<>{sheet.children}</>);
  for (const label of ['Store', 'Price', 'Product link or share text', 'Style / size / color', 'Currency', 'Channel', 'Address', 'Hours note', 'Tax rate', 'Shipping currency']) {
    expect(html).toContain(label);
  }
  sheet.onSubmit({ querySelector: () => ({ valueAsNumber: 50 }) } as unknown as HTMLFormElement);
  await vi.waitFor(() => expect(editForm()).toBeUndefined());
  expect(refresh).toHaveBeenCalledOnce();
  expect(hooks.saveOption).toHaveBeenCalledExactlyOnceWith(item.id, expect.objectContaining({ price: 50 }), option);
});

const people = {
  me: { user_id: 'a', display_name: 'Alice', animal: 'bunny' as const, color: '#E9A6AF' },
  partner: { user_id: 'b', display_name: 'Bob', animal: 'bear' as const, color: '#B8A1CB' },
};

function renderFrom(owner: boolean, origin?: string, hash = '', options = [option]) {
  const wish = { ...item, owner_id: owner ? 'a' : 'b' };
  const state = origin ? { from: { pathname: origin, key: 'list' } } : null;
  return renderToString(<MemoryRouter initialEntries={[{ pathname: '/items/i', hash, state }]}>
    <ItemDetail item={wish} list={list} options={options} people={people}
      owner={owner} refresh={async () => {}} onDeleted={async () => {}} />
  </MemoryRouter>);
}

it.each([true, false])('puts the thread before collapsed item details from Together (owner: %s)', owner => {
  const html = renderFrom(owner, '/together');
  const summary = html.match(/<section class="chat-item-summary".*?<\/section>/)?.[0];
  for (const text of ['item-thumb', 'Coat', '¥720.00', 'Taobao', owner ? 'Alice' : 'Bob']) expect(summary).toContain(text);
  expect(html).not.toContain('photo-gallery');
  expect(html).toContain('href="/together"');
  expect(html).toContain('Talk about it');
  expect(html).toContain('aria-label="Want it badly"');
  expect(html).not.toContain('aria-label="Edit item name"');
  expect(html).toContain('rows="1"');
  expect(html).toContain('aria-label="Write a note"');
  expect(html).toContain('placeholder="Say something…"');
  expect(html).toContain('type="submit" aria-label="Send"');
  expect(html).toContain('<details class="disclosure chat-item-details"><summary aria-expanded="false">Details and stores');
  expect(html.indexOf('comment-list')).toBeLessThan(html.indexOf('Details and stores'));
  expect(html.indexOf('Details and stores')).toBeLessThan(html.indexOf('Where to buy'));
  expect(html.indexOf('comment-list')).toBeLessThan(html.indexOf('aria-label="Reactions"'));
  expect(html.indexOf('aria-label="Reactions"')).toBeLessThan(html.indexOf('aria-label="Write a note"'));
  expect(html.includes('Save item')).toBe(owner);
});

it('opens Details and stores for a price link from Together', () => {
  const html = renderFrom(true, '/together', '#price');
  expect(html).toContain('class="disclosure chat-item-details" open=""');
  expect(html).toMatch(/<dialog[^>]*class="quick-edit-sheet".*?Edit store.*?name="store-price"/);
  expect(html.match(/<article class="option-card">.*?<\/article>/)?.[0]).toContain('Open product link');
});

it('opens the inline add-store form for a price link when there are no stores yet', () => {
  const html = renderFrom(true, '/', '#price', []);
  expect(html).toMatch(/<form class="option-form".*?name="store-price"/);
  expect(html).not.toContain('class="quick-edit-sheet"');
});

it.each(['/', undefined, '/other'])('keeps owner editors above the collapsed note chip from %s', origin => {
  const html = renderFrom(true, origin);
  const eachInOrder = ['<h1>Coat</h1>', 'Add photo', 'Chosen store', 'Wish overview', 'Where to buy', 'Add a store', 'Edit details', 'note-chip'].map(label => html.indexOf(label));
  expect(eachInOrder[0]).toBeGreaterThan(-1);
  expect(eachInOrder.slice(1).every((index, i) => index > eachInOrder[i])).toBe(true);
  expect(html).toContain('Talk about it');
  expect(html).toContain('class="note-chip" type="button" aria-expanded="false"');
  expect(html).not.toContain('aria-label="Write a note"');
});

it.each(['/partner', undefined, '/other'])('puts read-only partner details before reactions and the composer from %s', origin => {
  const html = renderFrom(false, origin);
  expect(html).toContain('Talk about it');
  expect(html).not.toContain('Save item');
  expect(html).not.toContain('Add a store');
  expect(html).not.toContain('note-chip');
  expect(html.indexOf('Where to buy')).toBeLessThan(html.indexOf('aria-label="Reactions"'));
  expect(html.indexOf('aria-label="Reactions"')).toBeLessThan(html.indexOf('aria-label="Write a note"'));
});
it('freshly checked prices have no stale-price label', () => expect(renderDetail(false, [{ ...option, price_checked_at: new Date().toISOString() }])).not.toContain('Price may have changed'));
it('renders separate store titles and variants, a price-check timestamp, and only set tax and shipping', () => {
  const stamp = new Date().toISOString();
  const html = renderDetail(false, [
    { ...option, store: null, url: 'https://www.amazon.com/product', currency: 'USD', tax_rate: 11, shipping_amount: 0, price_checked_at: stamp },
    { ...option, id: 'other', store: null, url: null, shipping_amount: null },
  ]);
  expect(html).toContain('<h3>amazon.com</h3><div class="tags"><span>Chosen</span></div></div><p class="option-variant">Blue</p>');
  expect(html).toContain('<h3>Store</h3>');
  expect(html).toContain('11% tax · Free shipping');
  expect(html).toContain(`<time dateTime="${stamp}" title="${new Date(stamp).toLocaleString()}">just now</time>`);
  expect(html.match(/>Lowest</g)).toHaveLength(1);
  expect(html.match(/shipping/g)).toHaveLength(1);
  expect(renderDetail(false, [{ ...option, shipping_amount: 5, shipping_currency: 'USD' }])).toContain('$5.00 shipping / order');
});
it('missing partner budget renders No budget yet', () => expect(renderToString(<BudgetPanel items={[]} options={[]} list={list} />)).toContain('Set your budget'));
it('only creator has activity deletion and forwarding is conditional', () => {
  const html = (userId: string, showForwarding: boolean) => renderToString(<ActivityForm userId={userId} list={list} activities={[list]} showForwarding={showForwarding} onSaved={async () => {}} />).replace(/<!--.*?-->/g, '');
  expect(html('a', false)).toContain('Delete activity'); expect(html('b', false)).not.toContain('Delete activity'); expect(html('a', false)).not.toContain('Shipping from China'); expect(html('a', true)).toContain('Shipping from China');
});
it('paid forwarding and actual spent are visible in summary', () => { const budget = { amount_usd: 600, forwarding_amount: 432, forwarding_currency: 'CNY', forwarding_paid: true } as Budget; const html = renderToString(<BudgetPanel items={[item]} options={[option]} budget={budget} list={list} />); expect(html).toContain('$110.00'); expect(html).toContain('Paid'); expect(html).toContain('$490.00'); });

it('shows an accessible progress bar and the amount over budget', () => {
  const budget = { amount_usd: 40, forwarding_amount: null, forwarding_currency: null, forwarding_paid: false } as Budget;
  const html = renderToString(<BudgetPanel items={[item]} options={[option]} budget={budget} list={list} />).replace(/<!--.*?-->/g, '');
  expect(html).toContain('role="progressbar"');
  expect(html).toContain('aria-label="Spent and planned $50.00 of $40.00"');
  expect(html).toContain('aria-valuemax="40"');
  expect(html).toContain('aria-valuenow="40"');
  expect(html).toContain('Over by $10.00');
});

it('does not show a progress bar when the budget is absent or zero', () => {
  const zero = { amount_usd: 0, forwarding_amount: null, forwarding_currency: null, forwarding_paid: false } as Budget;
  for (const budget of [undefined, zero]) {
    expect(renderToString(<BudgetPanel items={[item]} options={[option]} budget={budget} list={list} />)).not.toContain('role="progressbar"');
  }
});

it('uses the first-activity title only when no activities exist', () => {
  const form = (activities: List[]) => renderToString(<ActivityForm activities={activities} userId="a" onSaved={async () => {}} />);
  expect(form([])).toContain('<h1>Start your first activity</h1>');
  expect(form([list])).toContain('<h1>New activity</h1>');
});

it('defaults a new activity to the latest exchange rate', () => {
  const html = renderToString(<ActivityForm activities={[list]} defaultFx={7.25} userId="a" onSaved={async () => {}} />);
  expect(html.match(/<input[^>]+name="fx"[^>]*>/)?.[0]).toContain('value="7.25"');
});

const itemPhoto = { id: 'photo', item_id: item.id, option_id: null, owner_id: item.owner_id, path_full: 'photo-full.jpg', path_thumb: 'photo-thumb.jpg', width: 1200, height: 2400, created_at: '' };
function renderPhotoDetail(owner: boolean, photos = [itemPhoto], origin = '/') {
  const entry = { pathname: '/items/i', state: { from: { pathname: origin, key: 'list' } } };
  return renderToString(<MemoryRouter initialEntries={[entry]}><ItemDetail item={{ ...item, main_photo_id: photos[0]?.id ?? null }} list={list} options={[option]} photos={photos} owner={owner} refresh={async () => {}} onDeleted={async () => {}} /></MemoryRouter>);
}
it('offers a single-file Add photo picker when the item has no photo', () => {
  const html = renderPhotoDetail(true, []);
  expect(html).toContain('>Add photo</button>');
  expect(html).not.toContain('>Replace photo</button>');
  const inputs = html.match(/<input[^>]*type="file"[^>]*>/g);
  expect(inputs).toHaveLength(1);
  expect(inputs?.[0]).not.toMatch(/\bmultiple\b/);
});
it('places the owner photo trigger below the name and above the store details', () => {
  const html = renderPhotoDetail(true);
  const photo = html.indexOf('aria-label="Photo of Coat, open options"');
  expect(photo).toBeGreaterThan(html.indexOf('<h1>Coat</h1>'));
  expect(photo).toBeLessThan(html.indexOf('Chosen store'));
  for (const control of ['<h2>Photos</h2>', 'Add photo', 'Replace photo', 'Delete photo']) expect(html).not.toContain(control);
  const optionCard = html.match(/<article class="option-card">.*?<\/article>/)?.[0];
  expect(optionCard).toContain('Remove');
  expect(optionCard).not.toContain('photo-gallery');
});
it.each([[false, '/'], [true, '/partner']] as const)('renders view-only photos for owner=%s from %s', (owner, origin) => {
  const html = renderPhotoDetail(owner, [itemPhoto], origin);
  expect(html).toContain('<h1>Coat</h1><div class="photo-gallery" aria-busy="true">');
  expect(html).toContain('aria-label="Photo of Coat, open viewer"');
  for (const control of ['accept="image/', 'Add photo', 'Replace photo', 'Delete photo']) expect(html).not.toContain(control);
  expect(renderPhotoDetail(owner, [], origin)).not.toContain('photo-gallery');
});

it.each([false, true])('keeps the selected file and retries an item photo write (replacement: %s)', async replacing => {
  const write = replacing ? hooks.replacePhoto : hooks.uploadPhoto;
  write.mockReset().mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce(undefined);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const scope = hookScope();
  const photos = replacing ? [itemPhoto] : [];
  const render = () => renderWithHooks(scope, () => ItemDetail({
    item, list, options: [], photos, owner: true, refresh, onDeleted: async () => {},
  }));
  const file = new File(['photo'], 'coat.png', { type: 'image/png' });
  const photoSection = () => find(render(), type => type === ItemQuickEdit)!.afterHeading as ReactNode;
  const gallery = () => find(photoSection(), type => type === PhotoGallery)!;
  const { save } = gallery().actions as { save: (file: File) => void };
  const failure = () => find(photoSection(), type => type === PhotoSaveFeedback);
  save(file);
  await vi.waitFor(() => expect(failure()?.error).toBe('Could not upload coat.png. Connection lost'));
  expect(gallery().mainPhoto).toBe(replacing ? itemPhoto : undefined);
  expect(refresh).not.toHaveBeenCalled();
  const retry = find(PhotoSaveFeedback(failure() as Parameters<typeof PhotoSaveFeedback>[0]),
    (type, props) => type === 'button' && props.children === 'Retry')!.onClick as () => void;
  retry();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  const input = { ownerId: item.owner_id, itemId: item.id, file, ...(replacing ? { old: itemPhoto } : {}) };
  expect(write.mock.calls).toEqual([[input], [input]]);
  expect(failure()).toBeUndefined();
});
