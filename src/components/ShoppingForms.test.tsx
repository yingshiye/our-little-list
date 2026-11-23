import { Children, isValidElement, type FormEvent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Item, List } from '../lib/types';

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
  effect: undefined as (() => void | (() => void)) | undefined,
}));

// Exercise the form's actual submit handler using React elements in the Node test environment.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const slot = mock.stateIndex++;
    if (!(slot in mock.state)) mock.state[slot] = typeof initial === 'function' ? initial() : initial;
    return [mock.state[slot], (value: unknown) => {
      mock.state[slot] = typeof value === 'function' ? value(mock.state[slot]) : value;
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
}));
vi.mock('../lib/photos', () => ({ uploadPhoto: mock.upload }));
vi.mock('../lib/account', () => ({ client: () => ({ from: () => ({ insert: mock.insert, delete: mock.remove }) }) }));
vi.mock('../lib/shopping', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/shopping')>(),
  saveItem: mock.saveItem,
  saveList: mock.saveList,
  saveBudget: mock.saveBudget,
}));

import { ActivityForm, ItemForm, QuickAdd } from './ShoppingForms';

function find<P>(tree: ReactNode, type: string, matches: (props: P) => boolean = () => true): P | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<P & { children?: ReactNode }>(child)) continue;
    if (child.type === type && matches(child.props)) return child.props;
    const nested = find(child.props.children, type, matches);
    if (nested) return nested;
  }
}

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

it('keeps the saved quick-added item and renders the warning when its photo upload fails', async () => {
  mock.upload.mockRejectedValue(new Error('Storage unavailable'));
  const refresh = vi.fn().mockResolvedValue(undefined);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return QuickAdd({ listId: 'activity', userId: 'owner', refresh });
  };

  const initial = render();
  const name = find<{ required?: boolean; onChange: (event: { target: { value: string } }) => void }>(initial, 'input', props => !!props.required);
  name!.onChange({ target: { value: 'Coat' } });

  const ready = render();
  const picker = find<{ type: string; accept: string; multiple?: boolean; ref: { current: unknown } }>(ready, 'input', props => props.type === 'file');
  expect(picker?.accept).toBe('image/*');
  expect(picker?.multiple).toBeUndefined();
  const file = new Blob(['a photo'], { type: 'image/png' });
  const input = { files: [file], value: 'coat.png' };
  picker!.ref.current = input;

  const { onSubmit } = find<{ onSubmit: (event: FormEvent) => void }>(ready, 'form')!;
  const event = { preventDefault: vi.fn() } as unknown as FormEvent;
  onSubmit(event);
  onSubmit(event);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());

  expect(mock.insert).toHaveBeenCalledExactlyOnceWith({ list_id: 'activity', owner_id: 'owner', name: 'Coat' });
  expect(mock.upload).toHaveBeenCalledExactlyOnceWith({ ownerId: 'owner', itemId: 'new-item', file });
  expect(mock.insert.mock.invocationCallOrder[0]).toBeLessThan(mock.upload.mock.invocationCallOrder[0]);
  expect(mock.remove).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  expect(renderToStaticMarkup(render())).toContain('Saved, but the photo didn&#x27;t upload. Add it from the details page.');
});

it('confirms successful activity settings saves for three seconds and reports save failures', async () => {
  vi.useFakeTimers();
  const fields = new FormData();
  fields.set('name', 'Winter sale');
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
    return ActivityForm({ list, userId: 'owner', onSaved });
  };
  function submit() {
    const { onSubmit } = find<{ onSubmit: (event: FormEvent) => void }>(render(), 'form')!;
    onSubmit({ preventDefault: vi.fn() } as unknown as FormEvent);
  }

  submit();
  await vi.advanceTimersByTimeAsync(0);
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

it('lets quantity be stepped or typed and leaves saved coupon and deadline out of the item update', async () => {
  const item: Item = {
    id: 'coat', list_id: 'activity', owner_id: 'owner', name: 'Coat', priority: 'must', quantity: 1,
    coupon_code: 'KEEP', deadline: '2026-11-27', status: 'want', notes: null, actual_amount: null,
    actual_currency: null, chosen_option_id: null, main_photo_id: null, created_at: '', updated_at: '',
  };
  const refresh = vi.fn().mockResolvedValue(undefined);
  const render = () => {
    mock.stateIndex = mock.refIndex = 0;
    return ItemForm({ item, refresh });
  };
  const quantity = () => find<{ name: string; value: string; onChange: (event: { target: { value: string } }) => void }>(
    render(), 'input', props => props.name === 'quantity',
  )!;
  function press(label: string) {
    find<{ 'aria-label': string; onClick: () => void }>(render(), 'button', props => props['aria-label'] === label)!.onClick();
  }
  const html = renderToStaticMarkup(render());
  expect(html.match(/type="radio"/g)).toHaveLength(8);
  expect(html).toContain('<legend>Priority</legend>');
  expect(html).toContain('<legend>Status</legend>');
  expect(html).not.toContain('Coupon code');
  expect(html).not.toContain('Deadline');

  press('Decrease quantity');
  expect(quantity().value).toBe('1');
  press('Increase quantity');
  expect(quantity().value).toBe('2');
  quantity().onChange({ target: { value: '5' } });
  const fields = new FormData();
  fields.set('name', 'Coat');
  fields.set('quantity', quantity().value);
  vi.stubGlobal('FormData', vi.fn(function () { return fields; }));
  const { onSubmit } = find<{ onSubmit: (event: FormEvent) => void }>(render(), 'form')!;
  onSubmit({ preventDefault: vi.fn(), currentTarget: { querySelector: vi.fn() } } as unknown as FormEvent);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(mock.saveItem).toHaveBeenCalledExactlyOnceWith(item.id, {
    name: 'Coat', priority: 'must', quantity: 5, status: 'want', notes: null, actual_amount: null, actual_currency: null,
  });
});
