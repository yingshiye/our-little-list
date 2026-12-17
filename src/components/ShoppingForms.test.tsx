import { Children, isValidElement, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Item, List, Option } from '../lib/types';
import { Disclosure } from './Disclosure';
import { FocusableDisclosure } from './FocusableDisclosure';

const mock = vi.hoisted(() => ({
  state: [] as unknown[],
  stateIndex: 0,
  refs: [] as { current: unknown }[],
  refIndex: 0,
  upload: vi.fn(),
  insert: vi.fn(),
  remove: vi.fn(),
  saveItem: vi.fn(),
  saveList: vi.fn(),
  saveBudget: vi.fn(),
  animate: vi.fn(),
  effect: undefined as (() => void | (() => void)) | undefined,
}));

// Exercise the form's actual submit handler using React elements in the Node test environment.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const state = mock.state;
    const slot = mock.stateIndex++;
    if (!(slot in state)) state[slot] = typeof initial === 'function' ? initial() : initial;
    return [state[slot], (value: unknown) => {
      state[slot] = typeof value === 'function' ? value(state[slot]) : value;
    }];
  },
  useId: () => 'test-field',
  useRef(initial: unknown) {
    const slot = mock.refIndex++;
    return mock.refs[slot] ??= { current: initial };
  },
  useEffect(effect: () => void | (() => void)) {
    mock.effect = effect;
  },
  useImperativeHandle: () => {},
}));
vi.mock('motion/react', async importOriginal => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => false,
  animate: mock.animate,
}));
vi.mock('../lib/photos', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/photos')>(),
  uploadPhoto: mock.upload,
}));
vi.mock('../lib/account', () => ({ client: () => ({ from: () => ({ insert: mock.insert, delete: mock.remove }) }) }));
vi.mock('../lib/shopping', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/shopping')>(),
  saveItem: mock.saveItem,
  saveList: mock.saveList,
  saveBudget: mock.saveBudget,
}));

import { emptyOption } from '../lib/shopping';
import { ActivityForm, ItemChoice, NotesField, OptionCostsFields, QuantityField, QuickAdd } from './ShoppingForms';
import { QuickEditSheet } from './QuickEditSheet';

function find<P>(tree: ReactNode, type: string, matches: (props: P) => boolean = () => true): P | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<P & { children?: ReactNode }>(child)) continue;
    if (child.type === type && matches(child.props)) return child.props;
    const nested = find(child.props.children, type, matches);
    if (nested) return nested;
  }
}

it('steps tax by one, clamps to 0–30, and handles blanks and decimal rates', () => {
  const update = vi.fn();
  const cases = [
    [8, 'Increase tax rate', 9], [8, 'Decrease tax rate', 7],
    [30, 'Increase tax rate', 30], [0, 'Decrease tax rate', 0],
    [29.5, 'Increase tax rate', 30], [0.5, 'Decrease tax rate', 0],
    [null, 'Increase tax rate', 1], [null, 'Decrease tax rate', 0],
    [8.1, 'Increase tax rate', 9.1], [1.1, 'Decrease tax rate', 0.1],
  ] as const;
  for (const [tax_rate, label, expected] of cases) {
    update.mockClear();
    const fields = OptionCostsFields({ draft: { tax_rate, shipping_amount: null, currency: 'USD' }, history: [], update });
    find<{ 'aria-label': string; onClick: () => void }>(fields, 'button', props => props['aria-label'] === label)!.onClick();
    expect(update, `${tax_rate} · ${label}`).toHaveBeenCalledExactlyOnceWith({ tax_rate: expected });
  }
});

it('offers the latest shipping amount from the current price currency', () => {
  const usd: Option = { ...emptyOption(), id: 'usd', item_id: 'item', created_at: '2026-11-01', price_checked_at: '', shipping_amount: 4, shipping_currency: 'CNY' };
  const cny: Option = { ...usd, id: 'cny', created_at: '2026-11-02', currency: 'CNY', shipping_amount: 25, shipping_currency: 'USD' };
  const olderUsd: Option = { ...usd, id: 'older', created_at: '2026-10-31', shipping_amount: 8 };
  const update = vi.fn();
  for (const [currency, label, amount, other] of [
    ['USD', '$4.00', 4, '¥25.00'], ['CNY', '¥25.00', 25, '$4.00'],
  ] as const) {
    update.mockClear();
    const fields = OptionCostsFields({ draft: { tax_rate: null, shipping_amount: null, currency }, history: [usd, cny, olderUsd], update });
    const shortcut = (text: string) => find<{ children: string; onClick: () => void }>(fields, 'button', props => props.children === text);
    expect(shortcut('Free')).toBeDefined();
    expect(shortcut(other)).toBeUndefined();
    expect(shortcut('$8.00')).toBeUndefined();
    shortcut(label)!.onClick();
    expect(update).toHaveBeenCalledExactlyOnceWith({ shipping_amount: amount });
  }
});

beforeEach(() => {
  mock.state.length = mock.refs.length = 0;
  mock.effect = undefined;
  vi.resetAllMocks();
  mock.insert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'new-item' }, error: null }) }) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('focuses the wish name as the disclosure opens and saves every character typed immediately', async () => {
  mock.animate.mockReturnValue(Object.assign(Promise.resolve(), { stop: vi.fn() }));
  function mount<T>(render: () => T) {
    mock.state = [];
    mock.refs = [];
    mock.stateIndex = mock.refIndex = 0;
    return render();
  }

  const refresh = vi.fn().mockResolvedValue(undefined);
  const form = mount(() => QuickAdd({ listId: 'activity', userId: 'owner', refresh }));
  const name = find<{
    name: string; ref: { current: unknown }; onChange?: (event: { target: { value: string } }) => void;
  }>(form, 'input', props => props.name === 'wish-name')!;
  const input = { value: '', focus: vi.fn(), scrollIntoView: vi.fn() };
  name.ref.current = input;
  const outer = mount(() => FocusableDisclosure({
    focusOnOpen: '[name="wish-name"]', summary: open => open ? 'Close' : 'Add', children: form,
  }));
  const wrapper = find<{ children: ReactNode; ref: { current: unknown }; onClick?: (event: unknown) => void }>(outer, 'div')!;
  const disclosure = wrapper.children;
  if (!isValidElement<ComponentProps<typeof Disclosure>>(disclosure)) throw new Error('Expected the disclosure');
  const panel = mount(() => Disclosure(disclosure.props));
  const details = { open: false };
  const trigger = { parentElement: details, contains: () => true, getAttribute: () => 'false' };
  wrapper.ref.current = { querySelector: (selector: string) => selector === 'details > summary' ? trigger : input };
  find<{ ref: { current: unknown } }>(panel, 'div')!.ref.current = { inert: false };
  const toggle = find<{ onClick: (event: unknown) => void }>(panel, 'summary')!;

  toggle.onClick({ preventDefault: vi.fn(), currentTarget: trigger });
  wrapper.onClick?.({ target: trigger });
  expect(details.open).toBe(true);
  expect(input.focus).toHaveBeenCalledOnce();
  for (const char of 'ZZ test 6') {
    input.value += char;
    name.onChange?.({ target: input });
  }
  find<{ onSubmit: (event: unknown) => void }>(form, 'form')!.onSubmit({ preventDefault: vi.fn() });
  await vi.waitFor(() => expect(mock.insert).toHaveBeenCalledExactlyOnceWith({ list_id: 'activity', owner_id: 'owner', name: 'ZZ test 6' }));
  expect(mock.animate).not.toHaveBeenCalled();
  expect(input.scrollIntoView).not.toHaveBeenCalled();
});

it.each([false, true])('keeps the quick-add draft and photo and retries successfully (delayed rollback: %s)', async delayed => {
  mock.upload.mockRejectedValueOnce(new Error('Storage unavailable')).mockResolvedValueOnce(undefined);
  const removeItem = vi.fn().mockResolvedValue({ error: null });
  if (delayed) removeItem.mockRejectedValueOnce(new Error('Connection lost during cleanup'));
  mock.remove.mockReturnValue({ eq: removeItem });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const online = { onLine: false };
  vi.stubGlobal('navigator', online);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return QuickAdd({ listId: 'activity', userId: 'owner', refresh });
  };

  const name = find<{ name: string; ref: { current: unknown } }>(render(), 'input', props => props.name === 'wish-name');
  const draft = { value: 'Coat' };
  name!.ref.current = draft;
  find<{ 'aria-label': string; onClick: () => void }>(render(), 'button', props => props['aria-label'] === 'Add with details')!.onClick();
  const initial = render();
  const sheet = () => {
    let found: { onSubmit: () => void; error: string } | undefined;
    const visit = (tree: ReactNode) => {
      for (const child of Children.toArray(tree)) {
        if (!isValidElement<{ children?: ReactNode }>(child)) continue;
        if (child.type === QuickEditSheet) found = child.props as unknown as typeof found;
        else visit(child.props.children);
      }
    };
    visit(render());
    return found;
  };
  const sheetTitle = () => find<{ name: string; value: string }>(render(), 'input', props => props.name === 'wish-title');
  expect(sheetTitle()?.value).toBe('Coat');

  const picker = find<{ type: string; accept: string; multiple?: boolean; ref: { current: unknown }; onChange: (event: unknown) => void }>(
    initial, 'input', props => props.type === 'file',
  );
  expect(picker?.accept).toBe('image/*');
  expect(picker?.multiple).toBeUndefined();
  const file = new File(['a photo'], 'coat.png', { type: 'image/png' });
  const input = { files: [file], value: 'coat.png' };
  picker!.ref.current = input;
  picker!.onChange({ currentTarget: input });

  sheet()!.onSubmit();
  sheet()!.onSubmit();
  await vi.waitFor(() => expect(sheet()!.error).toContain(delayed
    ? 'Could not upload the photo or undo the add.'
    : 'Could not upload the photo.'));

  expect(mock.insert).toHaveBeenCalledExactlyOnceWith({ list_id: 'activity', owner_id: 'owner', name: 'Coat' });
  expect(mock.upload).toHaveBeenCalledExactlyOnceWith({ ownerId: 'owner', itemId: 'new-item', file });
  expect(mock.insert.mock.invocationCallOrder[0]).toBeLessThan(mock.upload.mock.invocationCallOrder[0]);
  expect(removeItem).toHaveBeenCalledExactlyOnceWith('id', 'new-item');
  expect(refresh).not.toHaveBeenCalled();
  expect(input.value).toBe('coat.png');
  expect(sheetTitle()?.value).toBe('Coat');
  expect(draft.value).toBe('Coat');
  expect(sheet()!.error).toContain('You appear to be offline.');

  online.onLine = true;
  sheet()!.onSubmit();
  await vi.waitFor(() => expect(renderToStaticMarkup(render())).toContain('Added &quot;Coat&quot;'));
  expect(mock.insert).toHaveBeenCalledTimes(2);
  expect(removeItem).toHaveBeenCalledTimes(delayed ? 2 : 1);
  expect(removeItem.mock.invocationCallOrder.at(-1)).toBeLessThan(mock.insert.mock.invocationCallOrder[1]);
  expect(mock.upload).toHaveBeenLastCalledWith({ ownerId: 'owner', itemId: 'new-item', file });
  expect(refresh).toHaveBeenCalledOnce();
  expect(sheet()).toBeUndefined();
  expect(draft.value).toBe('');
});

it('opens the details sheet for a pasted link and prefills it, but saves a plain name at once', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return QuickAdd({ listId: 'activity', userId: 'owner', refresh });
  };
  const bar = () => find<{ name: string; ref: { current: unknown }; onPaste: (event: unknown) => void }>(render(), 'input', props => props.name === 'wish-name')!;
  bar().ref.current = { value: '' };
  const paste = (text: string) => {
    const event = { clipboardData: { getData: () => text }, preventDefault: vi.fn() };
    bar().onPaste(event);
    return event;
  };

  expect(paste('St.Ives lotion').preventDefault).not.toHaveBeenCalled();
  expect(find<{ name: string }>(render(), 'input', props => props.name === 'wish-title')).toBeUndefined();
  expect(paste('Headphones https://www.amazon.com/dp/1').preventDefault).toHaveBeenCalledOnce();
  expect(find<{ name: string; value: string }>(render(), 'input', props => props.name === 'wish-title')!.value).toBe('Headphones');
  const markup = renderToStaticMarkup(render());
  expect(markup).toContain('value="Headphones https://www.amazon.com/dp/1"');
  expect(markup).toContain('Add wish');
  expect(mock.insert).not.toHaveBeenCalled();
});

it('confirms successful activity settings saves for three seconds and reports save failures', async () => {
  vi.useFakeTimers();
  const fields = new FormData();
  fields.set('name', ' SALE ');
  fields.set('fx', '7');
  fields.set('tax', '8');
  fields.set('budget', '1000');
  vi.stubGlobal('FormData', vi.fn(function () { return fields; }));
  const list: List = {
    id: 'activity', name: 'Sale', created_by: 'owner', default_tax_rate: 8, fx_cny_per_usd: 7, created_at: '',
  };
  const onSaved = vi.fn().mockResolvedValue(undefined);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return ActivityForm({ list, spaceId: 'space-a', activities: [list], userId: 'owner', onSaved });
  };
  function submit() {
    const { onSubmit } = find<{ onSubmit: (event: FormEvent) => void }>(render(), 'form')!;
    onSubmit({ preventDefault: vi.fn() } as unknown as FormEvent);
  }

  submit();
  await vi.advanceTimersByTimeAsync(0);
  expect(mock.saveList).toHaveBeenCalledExactlyOnceWith(list.id, { name: 'SALE', fx_cny_per_usd: 7, default_tax_rate: 8 });
  expect(onSaved).toHaveBeenCalledExactlyOnceWith('activity');
  expect(renderToStaticMarkup(render())).toContain('Saved');
  const cleanup = mock.effect?.();
  vi.advanceTimersByTime(2999);
  expect(renderToStaticMarkup(render())).toContain('Saved');
  vi.advanceTimersByTime(1);
  expect(renderToStaticMarkup(render())).not.toContain('Saved');
  cleanup?.();

  mock.saveBudget.mockRejectedValueOnce(new Error('Budget unavailable'));
  submit();
  await vi.advanceTimersByTimeAsync(0);
  const failed = renderToStaticMarkup(render());
  expect(failed).toContain('Activity details saved, but your budget was not saved: Budget unavailable');
  expect(failed).not.toContain('Saved');
});

it.each([false, true])('reports a duplicate activity name before writing (rename: %s)', async rename => {
  const existing: List = {
    id: 'existing', name: ' Winter Sale ', created_by: 'owner', default_tax_rate: 8, fx_cny_per_usd: 7, created_at: '',
  };
  const list = rename ? { ...existing, id: 'current', name: 'My activity' } : undefined;
  const fields = new FormData();
  fields.set('name', '  WINTER sale  ');
  fields.set('fx', '7');
  vi.stubGlobal('FormData', vi.fn(function () { return fields; }));
  const onSaved = vi.fn();
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return ActivityForm({ list, spaceId: 'space-a', activities: [existing, ...(list ? [list] : [])], userId: 'owner', onSaved });
  };

  find<{ onSubmit: (event: FormEvent) => void }>(render(), 'form')!.onSubmit({
    preventDefault: vi.fn(),
  } as unknown as FormEvent);
  await vi.waitFor(() => expect(renderToStaticMarkup(render())).toMatch(
    /role="alert"[^>]*>You already have an activity called &quot;WINTER sale&quot;\. Pick a different name\./,
  ));
  expect(mock.insert).not.toHaveBeenCalled();
  expect(mock.saveList).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

const coat: Item = {
  id: 'coat', list_id: 'activity', owner_id: 'owner', name: 'Coat', priority: 'must', quantity: 1,
  coupon_code: 'KEEP', deadline: '2026-11-27', status: 'want', notes: null, actual_amount: null,
  actual_currency: null, chosen_option_id: null, main_photo_id: null, created_at: '', updated_at: '',
};

function quantityEditor() {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return QuantityField({ item: coat, refresh });
  };
  type Input = { name: string; value: string; onChange: (event: { target: { value: string } }) => void; onBlur: () => void };
  const input = () => find<Input>(render(), 'input', props => props.name === 'quantity')!;
  function press(label: string) {
    find<{ 'aria-label': string; onClick: () => void }>(render(), 'button', props => props['aria-label'] === label)!.onClick();
  }
  function type(value: string) {
    input().onChange({ target: { value } });
    input().onBlur();
  }
  return { refresh, render, input, press, type };
}

const settle = () => new Promise(resolve => setTimeout(resolve));

it('saves quantity taps made during a slow write, one write at a time', async () => {
  const finish: (() => void)[] = [];
  mock.saveItem.mockImplementation(() => new Promise<void>(resolve => { finish.push(resolve); }));
  const editor = quantityEditor();
  editor.press('Increase quantity');
  editor.press('Increase quantity');
  editor.press('Increase quantity');
  expect(editor.input().value).toBe('4');
  expect(mock.saveItem.mock.calls).toEqual([['coat', { quantity: 2 }]]);
  finish[0]();
  await settle();
  expect(mock.saveItem.mock.calls).toEqual([['coat', { quantity: 2 }], ['coat', { quantity: 4 }]]);
  expect(editor.refresh).not.toHaveBeenCalled();
  finish[1]();
  await settle();
  expect(editor.refresh).toHaveBeenCalledOnce();
  expect(mock.saveItem).toHaveBeenCalledTimes(2);
});

it('returns to the saved quantity when a write fails and sends the next change', async () => {
  mock.saveItem.mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValue(undefined);
  const editor = quantityEditor();
  editor.press('Increase quantity');
  await settle();
  expect(editor.input().value).toBe('1');
  expect(renderToStaticMarkup(editor.render())).toMatch(/role="alert"[^>]*>Quantity not saved\. Connection lost/);
  expect(mock.saveItem).toHaveBeenCalledOnce();
  // The lost write may have reached the server, so even the old value is written again.
  editor.input().onBlur();
  await settle();
  expect(mock.saveItem).toHaveBeenLastCalledWith('coat', { quantity: 1 });
  expect(editor.refresh).toHaveBeenCalledOnce();
});

it('writes the shown quantity again after a failed write the user had already tapped back from', async () => {
  let fail!: (error: Error) => void;
  mock.saveItem.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { fail = reject; })).mockResolvedValue(undefined);
  const editor = quantityEditor();
  editor.press('Increase quantity');
  editor.press('Decrease quantity');
  fail(new Error('Connection lost'));
  await settle();
  expect(editor.input().value).toBe('1');
  // The reply was lost, so the server may hold 2 although the screen shows 1.
  editor.input().onBlur();
  await settle();
  expect(mock.saveItem.mock.calls).toEqual([['coat', { quantity: 2 }], ['coat', { quantity: 1 }]]);
});

it('keeps a saved quantity when only the refresh fails', async () => {
  mock.saveItem.mockResolvedValue(undefined);
  const editor = quantityEditor();
  editor.refresh.mockRejectedValueOnce(new Error('Connection lost'));
  editor.press('Increase quantity');
  await settle();
  expect(editor.input().value).toBe('2');
  expect(renderToStaticMarkup(editor.render())).toContain('Quantity saved, but could not refresh the wish.');
});

it.each(['', '0', '-2', '1.5'])('does not save the invalid quantity "%s"', async value => {
  const editor = quantityEditor();
  editor.type(value);
  await settle();
  expect(mock.saveItem).not.toHaveBeenCalled();
  expect(editor.input().value).toBe('1');
});

it('saves a typed quantity on leaving the field and never goes below one', async () => {
  mock.saveItem.mockResolvedValue(undefined);
  const editor = quantityEditor();
  editor.press('Decrease quantity');
  expect(mock.saveItem).not.toHaveBeenCalled();
  editor.type('5');
  await settle();
  expect(mock.saveItem).toHaveBeenCalledExactlyOnceWith('coat', { quantity: 5 });
});

it('saves priority and status on tap and restores the selection when saving fails', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  type Pills = { name: string; selected: string; onChange: (value: string) => void };
  function field(name: 'priority' | 'status') {
    const state: unknown[] = [];
    const refs: typeof mock.refs = [];
    const render = () => {
      mock.state = state; mock.refs = refs;
      mock.stateIndex = mock.refIndex = 0;
      return ItemChoice({ item: coat, field: name, refresh });
    };
    const pills = () => {
      const match = Children.toArray((render().props as { children: ReactNode }).children)
        .find(child => isValidElement<Pills>(child) && child.props.name === name);
      if (!isValidElement<Pills>(match)) throw new Error(`Expected the ${name} pills`);
      return match.props;
    };
    return { render, pills };
  }

  const status = field('status');
  status.pills().onChange('ordered');
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(mock.saveItem).toHaveBeenCalledExactlyOnceWith('coat', { status: 'ordered' });
  expect(status.pills().selected).toBe('ordered');

  mock.saveItem.mockRejectedValueOnce(new Error('Offline'));
  const priority = field('priority');
  priority.pills().onChange('want');
  await vi.waitFor(() => expect(renderToStaticMarkup(priority.render())).toContain('role="alert"'));
  expect(mock.saveItem).toHaveBeenLastCalledWith('coat', { priority: 'want' });
  expect(priority.pills().selected).toBe('must');
  expect(refresh).toHaveBeenCalledOnce();
});

it.each([['Black or sand ', 'Black or sand'], ['   ', null]])('saves notes from their sheet ("%s")', async (typed, notes) => {
  mock.saveItem.mockResolvedValue(undefined);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return NotesField({ item: { ...coat, notes: 'Old' }, refresh });
  };
  find<{ className: string; onClick: () => void }>(render(), 'button', props => props.className === 'notes-row')!.onClick();
  const field = find<{ value: string; onChange: (event: unknown) => void }>(render(), 'textarea')!;
  expect(field.value).toBe('Old');
  field.onChange({ target: { value: typed }, currentTarget: { style: {}, scrollHeight: 0 } });
  expect(mock.saveItem).not.toHaveBeenCalled();
  find<{ onSubmit: (form: unknown) => void }>(render(), QuickEditSheet as never)!.onSubmit({});
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(mock.saveItem).toHaveBeenCalledExactlyOnceWith('coat', { notes });
});
