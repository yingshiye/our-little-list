import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Item, Photo } from '../lib/types';
import { PhotoGallery, PhotoImage, PhotoLoadFeedback, usePhotoUrls } from './Photos';
import { ConfirmDelete } from './ShoppingForms';

type Effect = () => void | (() => void);
type Scope = {
  state: unknown[];
  refs: { current: unknown }[];
  effects: { deps: readonly unknown[]; cleanup?: () => void }[];
};
const hooks = vi.hoisted(() => ({
  scope: undefined as Scope | undefined,
  state: 0,
  effect: 0,
  pending: [] as Array<() => void>,
  sign: vi.fn(),
  ref: 0,
  layout: undefined as (() => void | (() => void)) | undefined,
}));

// Exercise the rendered event handlers in Vitest's Node environment.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const state = hooks.scope!.state;
    const slot = hooks.state++;
    if (!(slot in state)) state[slot] = initial;
    return [state[slot], (value: unknown) => { state[slot] = typeof value === 'function' ? value(state[slot]) : value; }];
  },
  useRef(initial: unknown) {
    return hooks.scope!.refs[hooks.ref++] ??= { current: initial };
  },
  useEffect(effect: Effect, deps?: readonly unknown[]) {
    const scope = hooks.scope!;
    const slot = hooks.effect++;
    const previous = scope.effects[slot];
    if (deps && previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
    hooks.pending.push(() => {
      previous?.cleanup?.();
      scope.effects[slot] = { deps: deps ?? [], cleanup: effect() || undefined };
    });
  },
  useLayoutEffect: (effect: () => void | (() => void)) => { hooks.layout = effect; },
}));
vi.mock('../lib/photos', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/photos')>(),
  signedUrls: hooks.sign,
}));
vi.mock('../lib/supabase', () => ({ supabase: null }));

type Element = ReactElement<{
  children?: ReactNode;
  ref?: { current: unknown };
  onClick?: (event?: unknown) => void;
  onChange?: (event: unknown) => void;
  onCancel?: (event: unknown) => void;
  onClose?: () => void;
  [key: string]: unknown;
}>;

function find(tree: ReactNode, matches: (element: Element) => boolean): Element | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<Element['props']>(child)) continue;
    if (matches(child)) return child;
    const nested = find(child.props.children, matches);
    if (nested) return nested;
  }
}

const scopes: Scope[] = [];
function testRenderer() {
  const scope: Scope = { state: [], refs: [], effects: [] };
  scopes.push(scope);
  return <T,>(component: () => T) => {
    hooks.scope = scope;
    hooks.state = hooks.ref = hooks.effect = 0;
    const tree = component();
    for (const effect of hooks.pending.splice(0)) effect();
    return tree;
  };
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    for (const effect of scope.effects) effect?.cleanup?.();
  }
  hooks.sign.mockReset();
  vi.useRealTimers();
});

function expand(element: Element) {
  return (element.type as (props: Element['props']) => ReactNode)(element.props);
}

const item = { id: 'item', name: 'Coat' } as Item;
const photo: Photo = { id: 'photo', item_id: item.id, option_id: null, owner_id: 'owner', path_full: 'full.jpg', path_thumb: 'thumb.jpg', width: 1200, height: 800, created_at: '' };
const secondPhoto = { ...photo, id: 'second', path_full: 'second-full.jpg', path_thumb: 'second-thumb.jpg' };
const view = 'Photo of Coat, open viewer';
const options = 'Photo of Coat, open options';

function setup(photos = [photo], owner = true, mainPhoto = photos[0]) {
  const render = testRenderer();
  const renderDialog = testRenderer();
  const renderConfirmation = testRenderer();
  const trigger = { focus: vi.fn() };
  const picker = { click: vi.fn() };
  const actions = { busy: false, save: vi.fn(), remove: vi.fn() };
  const gallery = () => render(() => PhotoGallery({ item, photos, mainPhoto, urls: new Map(), loading: false, actions: owner ? actions : undefined }));
  function open(label = options) {
    find(gallery(), element => element.props['aria-label'] === label)!.props.onClick!({ currentTarget: trigger });
  }
  function dialog() {
    const component = find(gallery(), element => Boolean(element.props.onClose))!;
    return renderDialog(() => expand(component)) as Element;
  }
  function confirmation() {
    const component = find(dialog(), element => element.type === ConfirmDelete)!;
    return renderConfirmation(() => expand(component)) as Element;
  }
  function input() {
    const field = find(gallery(), element => element.props.type === 'file')!;
    field.props.ref!.current = picker;
    return field;
  }
  return { actions, confirmation, dialog, gallery, input, open, picker, trigger };
}

const button = (tree: ReactNode, text: string) =>
  find(tree, element => element.type === 'button' && element.props.children === text);

it('keeps the replacement photo neutral until its URL and image are ready', () => {
  const renderGallery = testRenderer();
  const render = testRenderer();
  function hero(url?: string, loading = false) {
    const gallery = renderGallery(() => PhotoGallery({ item, photos: [secondPhoto], mainPhoto: secondPhoto,
      urls: url ? new Map([[secondPhoto.path_full, url]]) : new Map(), loading }));
    const image = find(gallery, element => element.type === PhotoImage)!;
    return render(() => expand(image));
  }
  const placeholder = (tree: ReactNode) => find(tree, element => element.props.className === 'photo-placeholder');
  const pending = hero(undefined, true);
  expect(placeholder(pending)?.props.children).toBeFalsy();
  expect(find(pending, element => element.type === 'img')).toBeUndefined();
  expect(placeholder(hero())?.props.children).toBe('▧');

  const downloading = hero('/new.jpg') as Element;
  expect(placeholder(downloading)?.props.children).toBeFalsy();
  expect(downloading.props['data-loaded']).toBeUndefined();
  const image = find(downloading, element => element.type === 'img')!;
  (image.props.onLoad as () => void)();
  expect((hero('/new.jpg') as Element).props['data-loaded']).toBe(true);
});

it.each(['Escape', 'backdrop'])('opens a labelled sheet, focuses View photo, and restores focus on %s', dismissal => {
  const gallery = setup();
  gallery.open();
  const dialog = gallery.dialog();
  expect(dialog.props).toMatchObject({ role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo options for Coat' });
  const native = { showModal: vi.fn(), close: vi.fn() };
  const viewButton = { focus: vi.fn() };
  dialog.props.ref!.current = native;
  button(dialog, 'View photo')!.props.ref!.current = viewButton;
  const cleanup = hooks.layout!();
  expect(native.showModal).toHaveBeenCalledOnce();
  expect(viewButton.focus).toHaveBeenCalledOnce();

  if (dismissal === 'Escape') {
    const preventDefault = vi.fn();
    dialog.props.onCancel!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
  } else {
    const backdrop = {};
    dialog.props.onClick!({ target: {}, currentTarget: backdrop });
    expect(gallery.dialog().props.role).toBe('dialog');
    dialog.props.onClick!({ target: backdrop, currentTarget: backdrop });
  }
  expect(find(gallery.gallery(), element => Boolean(element.props.onClose))).toBeUndefined();
  cleanup?.();
  hooks.layout!();
  expect(native.close).toHaveBeenCalledOnce();
  expect(gallery.trigger.focus).toHaveBeenCalledOnce();
});

it('opens the viewer from owner options or directly from a partner photo', () => {
  hooks.sign.mockResolvedValue(new Map());
  const owner = setup();
  owner.open();
  button(owner.dialog(), 'View photo')!.props.onClick!();
  expect(owner.dialog().props.className).toBe('photo-viewer');

  const partner = setup([photo], false);
  partner.open(view);
  expect(partner.dialog().props.className).toBe('photo-viewer');
  expect(find(partner.gallery(), element => element.props.type === 'file')).toBeUndefined();
});

it.each(['Replace photo', 'Add photo'])('opens a single-image picker with %s and saves the chosen file', label => {
  const replacing = label === 'Replace photo';
  const gallery = setup(replacing ? [photo] : []);
  const input = gallery.input();
  expect(input.props).toMatchObject({ type: 'file', accept: 'image/*', hidden: true });

  if (replacing) {
    gallery.open();
    const dialog = gallery.dialog();
    const native = { close: vi.fn() };
    dialog.props.ref!.current = native;
    gallery.picker.click.mockImplementation(() => expect(native.close).toHaveBeenCalledOnce());
    button(dialog, label)!.props.onClick!();
    expect(find(gallery.gallery(), element => Boolean(element.props.onClose))).toBeUndefined();
  } else {
    const placeholder = button(gallery.gallery(), label)!;
    expect(placeholder.props).toMatchObject({ className: 'photo-add', type: 'button' });
    placeholder.props.onClick!();
  }
  expect(gallery.picker.click).toHaveBeenCalledOnce();
  const file = new File(['image'], 'coat.png', { type: 'image/png' });
  const field = { files: [file], value: 'coat.png' };
  input.props.onChange!({ currentTarget: field });
  expect(gallery.actions.save).toHaveBeenCalledExactlyOnceWith(file);
  expect(field.value).toBe('');
});

it('uses the designated main photo and confirms deletion of the tapped legacy thumbnail', () => {
  const gallery = setup([photo, secondPhoto], true, secondPhoto);
  const primary = find(gallery.gallery(), element => element.props['aria-label'] === options)!;
  expect(find(primary, element => element.props.path === secondPhoto.path_full)).toBeDefined();
  const thumbnails = find(gallery.gallery(), element => element.props.className === 'photo-thumbnails');
  expect(find(thumbnails, element => element.props.path === photo.path_thumb)).toBeDefined();
  gallery.open('Photo 2 of Coat, open options');
  expect(button(gallery.dialog(), 'Replace photo')).toBeUndefined();
  gallery.confirmation().props.onClick!();
  expect(gallery.actions.remove).not.toHaveBeenCalled();
  button(gallery.confirmation(), 'Keep it')!.props.onClick!();
  expect(gallery.actions.remove).not.toHaveBeenCalled();
  gallery.confirmation().props.onClick!();
  find(gallery.confirmation(), element => element.props['aria-label'] === 'Confirm delete')!.props.onClick!();
  expect(gallery.actions.remove).toHaveBeenCalledExactlyOnceWith(photo);
});

it.each(['error', 'missing', 'slow'])('recovers when signed photo URLs are %s', async outcome => {
  vi.useFakeTimers();
  const path = photo.path_full;
  if (outcome === 'error') hooks.sign.mockRejectedValueOnce(new Error('Connection lost'));
  else if (outcome === 'missing') hooks.sign.mockResolvedValueOnce(new Map());
  else hooks.sign.mockImplementationOnce(() => new Promise(() => {}));
  hooks.sign.mockResolvedValueOnce(new Map([[path, '/photo.jpg']]));
  const render = testRenderer();
  const load = () => render(() => usePhotoUrls([path]));
  const feedback = () => PhotoLoadFeedback(load());

  expect(load().loading).toBe(true);
  expect(button(feedback(), 'Try again')).toBeUndefined();
  if (outcome === 'slow') {
    await vi.advanceTimersByTimeAsync(9_999);
    expect(button(feedback(), 'Try again')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2);
    expect(load()).toMatchObject({ loading: true, slow: true });
  } else {
    await vi.advanceTimersByTimeAsync(0);
    expect(load()).toMatchObject({ loading: false, failed: true });
    expect(find(feedback(), element => element.props.children === 'Could not load photos.')).toBeDefined();
  }

  button(feedback(), 'Try again')!.props.onClick!();
  expect(load().loading).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(load()).toMatchObject({ loading: false, failed: false, urls: new Map([[path, '/photo.jpg']]) });
  expect(button(feedback(), 'Try again')).toBeUndefined();
  expect(hooks.sign).toHaveBeenLastCalledWith([path], undefined, true);
});
