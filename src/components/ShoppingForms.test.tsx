import { Children, isValidElement, type FormEvent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  state: [] as unknown[],
  stateIndex: 0,
  refs: [] as { current: unknown }[],
  refIndex: 0,
  upload: vi.fn(),
  insert: vi.fn(),
  remove: vi.fn(),
}));

// Exercise the form's actual submit handler using React elements in the Node test environment.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const slot = mock.stateIndex++;
    if (!(slot in mock.state)) mock.state[slot] = initial;
    return [mock.state[slot], (value: unknown) => { mock.state[slot] = value; }];
  },
  useRef(initial: unknown) {
    const slot = mock.refIndex++;
    return mock.refs[slot] ??= { current: initial };
  },
}));
vi.mock('../lib/photos', () => ({ uploadPhoto: mock.upload }));
vi.mock('../lib/account', () => ({ client: () => ({ from: () => ({ insert: mock.insert, delete: mock.remove }) }) }));

import { QuickAdd } from './ShoppingForms';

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
  vi.resetAllMocks();
  mock.insert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'new-item' }, error: null }) }) });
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
