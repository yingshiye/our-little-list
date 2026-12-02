import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { emptyOption } from '../lib/shopping';
import type { Item, Option } from '../lib/types';
import { ItemQuickEdit } from './ItemQuickEdit';
import { QuickEditSheet } from './QuickEditSheet';
import { OptionCostsFields, StoreNameField } from './ShoppingForms';
import { Segments } from './Segments';

type HookScope = { state: unknown[]; refs: { current: unknown }[] };
const mock = vi.hoisted(() => ({
  scope: undefined as HookScope | undefined,
  index: 0,
  refIndex: 0,
  layoutEffect: undefined as (() => void | (() => void)) | undefined,
  saveItem: vi.fn(),
  saveOption: vi.fn(),
}));

// Run the rendered handlers directly in the project's Node test environment.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const { state } = mock.scope!;
    const slot = mock.index++;
    if (!(slot in state)) state[slot] = typeof initial === 'function' ? initial() : initial;
    return [state[slot], (value: unknown) => {
      state[slot] = typeof value === 'function' ? value(state[slot]) : value;
    }];
  },
  useRef(initial: unknown) {
    return mock.scope!.refs[mock.refIndex++] ??= { current: initial };
  },
  useId: () => 'test-field',
  useEffect: () => {},
  useLayoutEffect: (effect: () => void | (() => void)) => { mock.layoutEffect = effect; },
}));

vi.mock('../lib/supabase', () => ({ supabase: null }));
vi.mock('../lib/shopping', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/shopping')>(),
  saveItem: mock.saveItem,
  saveOption: mock.saveOption,
}));

function render<T>(scope: HookScope, component: () => T): T {
  mock.scope = scope;
  mock.index = mock.refIndex = 0;
  return component();
}

function find(tree: ReactNode, matches: (type: unknown, props: Record<string, unknown>) => boolean): ReactElement<Record<string, unknown>> | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue;
    if (matches(child.type, child.props)) return child;
    const nested = find(child.props.children as ReactNode, matches);
    if (nested) return nested;
  }
}

const option: Option = {
  ...emptyOption(), id: 'store', item_id: 'item', store: 'Target', price: 20,
  created_at: '', price_checked_at: '',
};

function setup(chosen?: Option, first?: Option, history = [option]) {
  const item = { id: 'item', name: 'Coat', chosen_option_id: chosen?.id ?? null } as Item;
  const refresh = vi.fn().mockResolvedValue(undefined);
  const editorScope = { state: [], refs: [] };
  const fieldScope = { state: [], refs: [] };
  const dialogScope = { state: [], refs: [] };
  const editor = () => render(editorScope, () => ItemQuickEdit({ item, chosen, first, history, fx: 7.2, refresh }));
  function open(label: string) {
    const button = find(editor(), (type, props) => type === 'button' &&
      (props['aria-label'] === label || Boolean(find(props.children as ReactNode, (tag, child) => tag === 'span' && child.children === label))));
    const trigger = { focus: vi.fn() };
    (button!.props.onClick as (event: unknown) => void)({ currentTarget: trigger });
    return trigger;
  }
  function fields() {
    const sheet = find(editor(), (_type, props) => Boolean(props.sheet))!;
    const component = sheet.type as (props: typeof sheet.props) => ReactNode;
    return render(fieldScope, () => component(sheet.props));
  }
  function dialog() {
    const props = find(fields(), type => type === QuickEditSheet)!.props as ComponentProps<typeof QuickEditSheet>;
    return render(dialogScope, () => QuickEditSheet(props));
  }
  function submit(price?: number) {
    const form = find(dialog(), type => type === 'form')!;
    const input = find(form.props.children as ReactNode, (type, props) => type === 'input' && props.name === 'store-price');
    (form.props.onSubmit as (event: unknown) => void)({
      preventDefault: vi.fn(),
      currentTarget: { querySelector: () => input && { valueAsNumber: price ?? Number(input.props.defaultValue) } },
    });
  }
  return { editor, open, fields, dialog, refresh, submit };
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.saveItem.mockResolvedValue(undefined);
  mock.saveOption.mockImplementation(async (_id, input) => ({ ...option, ...input }));
});

it('opens a labelled item-name sheet and moves focus to its input', () => {
  const editor = setup(option);
  editor.open('Edit item name');
  const dialog = editor.dialog();
  expect(dialog.props).toMatchObject({ role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'test-field' });
  expect(find(dialog, type => type === 'h2')?.props).toMatchObject({ id: 'test-field', children: 'Edit item name' });
  expect(find(dialog, type => type === 'input')?.props.value).toBe('Coat');

  const focus = vi.fn(), showModal = vi.fn();
  Object.assign(dialog.props.ref, { current: { showModal, querySelector: () => ({ focus }) } });
  mock.layoutEffect!();
  expect(showModal).toHaveBeenCalledOnce();
  expect(focus).toHaveBeenCalledOnce();
});

it('saves a decimal price, refreshes, and closes with Saved feedback', async () => {
  const editor = setup(option);
  editor.open('Price');
  editor.submit(12.75);
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());

  expect(mock.saveOption).toHaveBeenCalledExactlyOnceWith('item', { ...emptyOption(), store: 'Target', price: 12.75 }, option);
  expect(mock.saveItem).not.toHaveBeenCalled();
  const edited = editor.editor();
  expect(find(edited, (_type, props) => Boolean(props.sheet))).toBeUndefined();
  const feedback = find(edited, (type, props) => type === 'span' && props.role === 'status')!;
  expect(find(feedback.props.children as ReactNode, (_type, props) => props.className === 'save-notice saved')).toBeDefined();
});

it('saves the price in the form when Save is tapped immediately after typing', async () => {
  const editor = setup({ ...option, price: 1 });
  editor.open('Price');
  const form = find(editor.dialog(), type => type === 'form')!;
  const input = find(form.props.children as ReactNode, (type, props) => type === 'input' && props.name === 'store-price')!;
  const livePrice = { valueAsNumber: Number(input.props.defaultValue) };
  livePrice.valueAsNumber = 12;
  (form.props.onSubmit as (event: unknown) => void)({
    preventDefault: vi.fn(),
    currentTarget: { querySelector: () => livePrice },
  });

  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption.mock.calls[0][1]).toMatchObject({ price: 12 });
});

it('converts and restores shipping in the price sheet while keeping the price input unchanged', async () => {
  const cny = { ...option, currency: 'CNY' as const, shipping_amount: 10, price: 99 };
  const editor = setup(cny);
  editor.open('Price');
  const shipping = () => find(editor.fields(), type => type === OptionCostsFields)!.props.draft;
  function choose(currency: 'USD' | 'CNY') {
    const props = find(editor.fields(), type => type === Segments)!.props as ComponentProps<typeof Segments<'USD' | 'CNY'>>;
    const button = find(Segments(props), (type, attrs) => type === 'button' && attrs.children === currency)!;
    (button.props.onClick as (event: unknown) => void)({ currentTarget: {} });
  }
  choose('USD');
  expect(shipping()).toMatchObject({ currency: 'USD', shipping_amount: 1.39 });
  choose('CNY');
  expect(shipping()).toMatchObject({ currency: 'CNY', shipping_amount: 10 });
  choose('USD');
  expect(find(editor.fields(), (_type, props) => props.name === 'store-price')?.props.defaultValue).toBe(99);
  editor.submit();
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption).toHaveBeenCalledExactlyOnceWith('item', expect.objectContaining({
    price: 99, currency: 'USD', shipping_amount: 1.39, shipping_currency: 'USD',
  }), cny);
  expect(mock.saveOption.mock.calls[0][1]).not.toHaveProperty('shippingBasis');
});

it('edits and chooses the first existing option when none is chosen', async () => {
  const editor = setup(undefined, option);
  editor.open('Price');
  editor.submit();
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption.mock.calls[0][2]).toBe(option);
  expect(mock.saveItem).toHaveBeenCalledExactlyOnceWith('item', { chosen_option_id: option.id });
});

it('extracts a pasted share URL and fills in the store and currency', async () => {
  const editor = setup({ ...option, store: null, shipping_amount: 2 });
  editor.open('Link');
  const input = find(editor.fields(), type => type === 'input')!;
  expect(input.props).toMatchObject({ autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, inputMode: 'url' });
  const preventDefault = vi.fn();
  (input.props.onPaste as (event: unknown) => void)({
    clipboardData: { getData: () => '\u3010\u6dd8\u5b9d\u3011\u9650\u65f6\u4f18\u60e0\nhttps://m.tb.cn/h.abc\n\u70b9\u51fb\u94fe\u63a5\u76f4\u63a5\u6253\u5f00' },
    preventDefault,
  });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(find(editor.fields(), type => type === 'input')?.props.value).toBe('https://m.tb.cn/h.abc');
  editor.submit();
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption.mock.calls[0][1]).toMatchObject({ store: 'Taobao', currency: 'CNY', url: 'https://m.tb.cn/h.abc' });
  expect(mock.saveOption.mock.calls[0][1]).toMatchObject({ price: 20, shipping_amount: 14.4, shipping_currency: 'CNY' });
});

it.each([
  [false, 'https://a.co/coat', 'USD', 1.39],
  [true, 'https://m.tb.cn/h.abc', 'CNY', 10],
] as const)('saves shipping after a typed link changes the price currency (switched back: %s)', async (switchedBack, url, currency, shipping_amount) => {
  const cny = { ...option, currency: 'CNY' as const, shipping_amount: 10 };
  const editor = setup(cny);
  editor.open('Link');
  const changeLink = (value: string) => {
    const input = find(editor.fields(), type => type === 'input')!;
    (input.props.onChange as (event: unknown) => void)({ target: { value } });
  };
  changeLink('https://a.co/coat');
  if (switchedBack) changeLink(url);
  editor.submit();
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption).toHaveBeenCalledExactlyOnceWith('item', expect.objectContaining({
    url, price: 20, currency, shipping_amount, shipping_currency: currency,
  }), cny);
});

it('filters store suggestions as you type and saves the name picked in the sheet', async () => {
  const history = ['Amazon', 'Best Buy', 'Costco', 'Nordstrom', 'Target', 'Tmall', 'Walmart'].map(store => ({ ...option, store }));
  const editor = setup({ ...option, store: null }, undefined, history);
  editor.open('Store');
  const store = () => StoreNameField(find(editor.fields(), type => type === StoreNameField)!.props as ComponentProps<typeof StoreNameField>);
  const input = () => find(store(), type => type === 'input')!.props;
  const suggestions = () => find(store(), (_type, props) => props['aria-label'] === 'Previously used stores')!.props.children as ReactNode[];
  expect(suggestions()).toHaveLength(6);
  expect(input().list).toBeUndefined();
  expect(find(store(), type => type === 'datalist')).toBeUndefined();

  (input().onChange as (event: unknown) => void)({ target: { value: ' urg ' } });
  expect(find(store(), (_type, props) => props['aria-label'] === 'Previously used stores')).toBeUndefined();
  (input().onChange as (event: unknown) => void)({ target: { value: ' ARG ' } });
  expect(suggestions()).toHaveLength(1);
  const chip = find(suggestions(), type => type === 'button')!;
  expect(chip.props).toMatchObject({ type: 'button', children: 'Target' });
  (chip.props.onClick as () => void)();

  expect(input().value).toBe('Target');
  editor.submit();
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption.mock.calls[0][1]).toMatchObject({ store: 'Target' });
});

it('reuses a new option if choosing it fails and the user retries', async () => {
  mock.saveItem.mockRejectedValueOnce(new Error('Could not choose this store.'));
  const editor = setup();
  editor.open('Price');
  editor.submit(12.75);
  await vi.waitFor(() => expect(find(editor.editor(), (_type, props) => props.error === 'Could not choose this store.')).toBeDefined());
  editor.submit(12.75);
  await vi.waitFor(() => expect(editor.refresh).toHaveBeenCalledOnce());
  expect(mock.saveOption.mock.calls.map(([, , previous]) => previous?.id)).toEqual([undefined, option.id]);
  expect(mock.saveItem.mock.calls).toEqual([
    ['item', { chosen_option_id: option.id }],
    ['item', { chosen_option_id: option.id }],
  ]);
});

it('handles native Escape cancellation and restores focus to the trigger', async () => {
  const editor = setup(option);
  const trigger = editor.open('Price');
  const dialog = editor.dialog();
  const native = { open: false, querySelector: () => null, showModal: () => { native.open = true; }, close: () => { native.open = false; } };
  Object.assign(dialog.props.ref, { current: native });
  const cleanup = mock.layoutEffect!();

  const preventDefault = vi.fn();
  dialog.props.onCancel({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(find(editor.editor(), (_type, props) => Boolean(props.sheet))).toBeUndefined();
  cleanup?.();
  await Promise.resolve();

  expect(native.open).toBe(false);
  expect(trigger.focus).toHaveBeenCalledOnce();
  expect(mock.saveOption).not.toHaveBeenCalled();
});

it('focuses the price field on entry and restores the referenced Edit button and page scroll on close', async () => {
  const button = { focus: vi.fn() };
  const trigger = { current: button } as unknown as { current: HTMLButtonElement | null };
  const dialog = render({ state: [], refs: [] }, () => QuickEditSheet({
    title: 'Edit store', trigger, initialFocus: '[name="store-price"]', busy: false, error: '',
    onClose: vi.fn(), onSubmit: vi.fn(), children: null,
  }));
  const focus = vi.fn();
  const view = { scrollX: 0, scrollY: 360, scrollTo: vi.fn(), requestAnimationFrame: vi.fn() };
  const native = {
    open: false, querySelector: vi.fn(() => ({ focus })), ownerDocument: { defaultView: view },
    showModal: () => { native.open = true; }, close: () => { native.open = false; },
  };
  Object.assign(dialog.props.ref, { current: native });
  const cleanup = mock.layoutEffect!();
  expect(native.querySelector).toHaveBeenCalledWith('[name="store-price"]');
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  trigger.current = null;
  cleanup?.();
  await Promise.resolve();
  expect(view.scrollTo).toHaveBeenCalledWith(0, 360);
  expect(button.focus).toHaveBeenCalledWith({ preventScroll: true });
});
