import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ItemTalk, type SocialPeople } from './ItemTalk';
import { ConfirmDelete } from './ShoppingForms';
import type { SocialData } from '../lib/social';
import type { Comment, Reaction } from '../lib/types';

type Effect = () => void | (() => void);
type HookScope = { slots: unknown[]; effects: Array<{ deps: readonly unknown[]; cleanup?: () => void }> };
const hooks = vi.hoisted(() => ({
  scope: null as HookScope | null,
  index: 0,
  pending: [] as Array<() => void>,
}));
const mocks = vi.hoisted(() => ({
  loadSocial: vi.fn(),
  addComment: vi.fn(),
  deleteComment: vi.fn(),
  setReaction: vi.fn(),
}));

// Use the real component event handlers and effects in Vitest's Node environment.
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState(initial: unknown) {
      const scope = hooks.scope;
      if (!scope) return react.useState(initial);
      const index = hooks.index++;
      if (!(index in scope.slots)) scope.slots[index] = typeof initial === 'function' ? initial() : initial;
      return [scope.slots[index], (next: unknown) => {
        scope.slots[index] = typeof next === 'function' ? next(scope.slots[index]) : next;
      }];
    },
    useRef(initial: unknown) {
      const scope = hooks.scope;
      if (!scope) return react.useRef(initial);
      const index = hooks.index++;
      return scope.slots[index] ??= { current: initial };
    },
    useEffect(effect: Effect, deps: readonly unknown[] = []) {
      const scope = hooks.scope;
      if (!scope) return react.useEffect(effect, deps);
      const index = hooks.index++;
      const previous = scope.effects[index];
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
      hooks.pending.push(() => {
        previous?.cleanup?.();
        scope.effects[index] = { deps, cleanup: effect() || undefined };
      });
    },
  };
});
vi.mock('motion/react', async importOriginal => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    motion: new Proxy(actual.motion, {
      get(target, property, receiver) {
        if (property === 'li') return ({ children }: import('react').ComponentProps<'li'>) => <li>{children}</li>;
        return Reflect.get(target, property, receiver);
      },
    }),
  };
});
vi.mock('../lib/social', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/social')>(),
  ...mocks,
}));

const people: SocialPeople = {
  me: { user_id: 'alex', display_name: 'Alex', animal: 'bunny', color: '#E9A6AF' },
  partner: { user_id: 'sam', display_name: 'Sam', animal: 'cat', color: '#D9AE72' },
};
const mine: Comment = { id: 'my-note', item_id: 'lamp', author_id: 'alex', body: 'Blue\n<b>hi</b>', created_at: '2026-11-22T12:00:00Z' };
const other: Comment = { ...mine, id: 'their-note', author_id: 'sam', body: 'Looks nice', created_at: '2026-11-22T13:00:00Z' };
const heart: Reaction = { item_id: 'lamp', user_id: 'alex', emoji: 'heart', created_at: mine.created_at };
const fire: Reaction = { ...heart, emoji: 'love', created_at: other.created_at };
const empty: SocialData = { comments: [], reactions: [] };
let talk: HookScope;
let confirm: HookScope;
let visibility: { visibilityState: string };

function renderWithHooks(scope: HookScope, component: () => ReactNode) {
  hooks.scope = scope;
  hooks.index = 0;
  try {
    return component();
  } finally {
    hooks.scope = null;
    for (const effect of hooks.pending.splice(0)) effect();
  }
}

const render = (mode?: Parameters<typeof ItemTalk>[0]['mode']) => renderWithHooks(talk, () => ItemTalk({ itemId: 'lamp', people, mode }));
const markup = (tree: ReactNode = render()) => renderToStaticMarkup(tree);
const flush = () => vi.advanceTimersByTimeAsync(0);

function collect<Props>(tree: ReactNode, type: unknown): Props[] {
  return Children.toArray(tree).flatMap(child => {
    if (!isValidElement<Props & { children?: ReactNode }>(child)) return [];
    return child.type === type ? [child.props] : collect<Props>(child.props.children, type);
  });
}

function button(label: string, tree = render()) {
  return collect<{ 'aria-label'?: string; 'aria-pressed'?: boolean; disabled?: boolean; children: ReactNode; onClick(): void }>(
    tree, 'button',
  ).find(props => props['aria-label'] === label || props.children === label)!;
}

function textarea(tree = render()) {
  return collect<{ value: string; onChange(e: { target: { value: string } }): void }>(tree, 'textarea')[0];
}

function send(tree = render()) {
  collect<{ onSubmit(e: { preventDefault(): void }): void }>(tree, 'form')[0].onSubmit({ preventDefault: vi.fn() });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  talk = { slots: [], effects: [] };
  confirm = { slots: [], effects: [] };
  visibility = { visibilityState: 'visible' };
  vi.stubGlobal('document', visibility);
  mocks.loadSocial.mockResolvedValue(empty);
});

afterEach(() => {
  for (const effect of talk.effects) effect?.cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows both authors and literal plain text, with confirmation and deletion only on my note', async () => {
  mocks.loadSocial.mockResolvedValue({ comments: [other, mine], reactions: [] });
  mocks.deleteComment.mockResolvedValue(undefined);
  render();
  await flush();
  const tree = render();
  const [myMarkup, theirMarkup] = markup(tree).match(/<li>.*?<\/li>/gs)!;
  expect(myMarkup).toContain('Alex');
  expect(myMarkup).toContain('bunny avatar');
  expect(myMarkup).toContain('Blue\n&lt;b&gt;hi&lt;/b&gt;');
  expect(myMarkup).toContain('Delete note');
  expect(theirMarkup).toContain('Sam');
  expect(theirMarkup).not.toContain('Delete note');

  const [control] = collect<Parameters<typeof ConfirmDelete>[0]>(tree, ConfirmDelete);
  const renderConfirm = () => renderWithHooks(confirm, () => ConfirmDelete(control));
  button('Delete note', renderConfirm()).onClick();
  expect(mocks.deleteComment).not.toHaveBeenCalled();
  button('Confirm delete', renderConfirm()).onClick();
  await flush();
  expect(mocks.deleteComment).toHaveBeenCalledExactlyOnceWith(mine.id);
  expect(markup()).not.toContain('Blue');
  expect(markup()).toContain(other.body);
});

function openConfirmation(label: string) {
  const onDelete = vi.fn();
  const buttonLabel = label === 'store' ? 'Remove' : undefined;
  const renderConfirm = () => renderWithHooks(confirm, () => ConfirmDelete({ label, buttonLabel, busy: false, onDelete }));
  button(label === 'store' ? 'Remove store' : `Delete ${label}`, renderConfirm()).onClick();
  const group = collect<{ 'aria-label': string; ref(node: unknown): void | (() => void) }>(renderConfirm(), 'div')
    .find(props => props['aria-label'] === `Confirm ${label}`)!;
  expect(onDelete).not.toHaveBeenCalled();
  return group.ref;
}

it.each(['store', 'item'])('scrolls a covered %s confirmation above the composer on the next frame', label => {
  const attach = openConfirmation(label);
  const requestAnimationFrame = vi.fn((_callback: FrameRequestCallback) => 1);
  const scrollBy = vi.fn();
  const scrollIntoView = vi.fn();
  const getBoundingClientRect = vi.fn(() => ({ bottom: 820 }));
  attach({
    ownerDocument: { defaultView: { requestAnimationFrame, scrollBy, innerHeight: 874 } },
    closest: () => ({ querySelector: () => ({ getBoundingClientRect: () => ({ top: 764 }) }) }),
    getBoundingClientRect,
    scrollIntoView,
  });
  expect(requestAnimationFrame).toHaveBeenCalledOnce();
  expect(getBoundingClientRect).not.toHaveBeenCalled();
  requestAnimationFrame.mock.calls[0][0](0);
  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 72, behavior: 'instant' });
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it.each(['photo', 'activity'])('uses native nearest scrolling for a %s confirmation', label => {
  const attach = openConfirmation(label);
  const requestAnimationFrame = vi.fn((_callback: FrameRequestCallback) => 1);
  const cancelAnimationFrame = vi.fn();
  const scrollBy = vi.fn();
  const scrollIntoView = vi.fn();
  const cleanup = attach({
    ownerDocument: { defaultView: { requestAnimationFrame, cancelAnimationFrame, scrollBy } },
    closest: () => null,
    scrollIntoView,
  });
  expect(scrollIntoView).not.toHaveBeenCalled();
  requestAnimationFrame.mock.calls[0][0](0);
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
  expect(scrollBy).not.toHaveBeenCalled();
  cleanup?.();
  expect(cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(1);
});

it('loads counts while collapsed, opens the thread and composer, and preserves a draft across toggles', async () => {
  mocks.loadSocial.mockResolvedValue({ comments: [mine, other], reactions: [heart] });
  render('edit');
  await flush();
  const collapsed = render('edit');
  expect(markup(collapsed)).toContain('2 notes');
  expect(markup(collapsed)).toContain('♥ 1');
  expect(markup(collapsed)).not.toContain('Write a note');

  const chip = (tree: ReactNode) => collect<{ className?: string; 'aria-expanded'?: boolean; onClick(): void }>(tree, 'button')
    .find(props => props.className === 'note-chip')!;
  chip(collapsed).onClick();
  const expanded = render('edit');
  expect(chip(expanded)['aria-expanded']).toBe(true);
  expect(markup(expanded)).toContain(other.body);
  expect(markup(expanded)).toContain('aria-label="Write a note"');

  textarea(expanded).onChange({ target: { value: 'I’m still thinking' } });
  chip(expanded).onClick();
  const closed = render('edit');
  expect(markup(closed)).not.toContain('Write a note');
  chip(closed).onClick();
  expect(markup(render('edit'))).toContain('I’m still thinking');
});

it('updates the scroll clearance when the composer grows and clears it on close', () => {
  const style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  const footer = { offsetHeight: 109, ownerDocument: { documentElement: { style } } };
  const disconnect = vi.fn();
  const observe = vi.fn();
  let onResize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { onResize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const toggle = (tree: ReactNode) => collect<{ className?: string; onClick(): void }>(tree, 'button')
    .find(control => control.className === 'note-chip')!.onClick();
  const composerRef = collect<{ id?: string; ref?: { current: typeof footer | null } }>(render('edit'), 'div')
    .find(div => div.id === 'note-composer-lamp')!.ref!;
  composerRef.current = footer;
  toggle(render('edit'));
  const open = render('edit');
  expect(observe).toHaveBeenCalledWith(footer);
  expect(style.setProperty).toHaveBeenLastCalledWith('--note-composer-height', '109px');

  footer.offsetHeight = 167;
  onResize();
  expect(style.setProperty).toHaveBeenLastCalledWith('--note-composer-height', '167px');

  toggle(open);
  render('edit');
  expect(disconnect).toHaveBeenCalledOnce();
  expect(style.removeProperty).toHaveBeenCalledWith('--note-composer-height');
});

it('scrolls to the newest note on load and send while leaving the scroll position alone on polls', async () => {
  mocks.loadSocial.mockResolvedValue({ comments: [other, mine], reactions: [] });
  mocks.addComment.mockResolvedValue({ ...mine, id: 'sent-note', created_at: '2026-11-22T14:00:00Z' });
  const [list] = collect<{ ref: { current: { scrollHeight: number; scrollTop: number } | null } }>(render('chat'), 'ul');
  const thread = { scrollHeight: 420, scrollTop: 0 };
  list.ref.current = thread;
  await flush();
  render('chat');
  expect(thread.scrollTop).toBe(420);

  thread.scrollTop = 100;
  await vi.advanceTimersByTimeAsync(30_000);
  render('chat');
  expect(thread.scrollTop).toBe(100);

  textarea(render('chat')).onChange({ target: { value: 'One more note' } });
  send(render('chat'));
  await flush();
  thread.scrollHeight = 480;
  render('chat');
  expect(thread.scrollTop).toBe(480);
});

it('sets aria-pressed optimistically, restores it on error, then supports changing and clearing the choice', async () => {
  mocks.loadSocial.mockResolvedValue({ comments: [], reactions: [heart] });
  let fail!: (reason: Error) => void;
  mocks.setReaction.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  render();
  await flush();

  expect(button('Love it')['aria-pressed']).toBe(true);
  button('Want it badly').onClick();
  expect(button('Love it')['aria-pressed']).toBe(false);
  expect(button('Want it badly')['aria-pressed']).toBe(true);
  expect(button('Skip it').disabled).toBe(true);
  fail(new Error('Could not save reaction.'));
  await flush();
  expect(button('Love it')['aria-pressed']).toBe(true);
  expect(button('Want it badly')['aria-pressed']).toBe(false);
  expect(markup()).toContain('Could not save reaction.');

  mocks.setReaction.mockResolvedValueOnce({ reactions: [fire] }).mockResolvedValueOnce({ reactions: [] });
  button('Want it badly').onClick();
  await flush();
  expect(button('Want it badly')['aria-pressed']).toBe(true);
  button('Want it badly').onClick();
  expect(button('Want it badly')['aria-pressed']).toBe(false);
  expect(mocks.setReaction).toHaveBeenLastCalledWith('lamp', 'alex', null, [fire]);
  await flush();
  expect(button('Want it badly')['aria-pressed']).toBe(false);
});

it('keeps the saved choice and warns if cleaning up older reactions fails', async () => {
  mocks.loadSocial.mockResolvedValue({ comments: [], reactions: [heart] });
  mocks.setReaction.mockResolvedValue({ reactions: [heart, fire], warning: 'Tap a reaction to retry.' });
  render();
  await flush();
  button('Want it badly').onClick();
  await flush();
  expect(button('Want it badly')['aria-pressed']).toBe(true);
  expect(button('Love it')['aria-pressed']).toBe(false);
  expect(markup()).toContain('Tap a reaction to retry.');
});

it('disables sending during a write and keeps the input after an error', async () => {
  let fail!: (reason: Error) => void;
  mocks.addComment.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  render();
  await flush();
  textarea().onChange({ target: { value: 'My unfinished note' } });
  send();
  expect(button('Send').disabled).toBe(true);
  fail(new Error('Could not reach the server.'));
  await flush();
  expect(button('Send').disabled).toBe(false);
  expect(textarea().value).toBe('My unfinished note');
  expect(markup()).toContain('Could not reach the server.');
});

it('shows remaining characters after 450 and clears a draft when it is sent', async () => {
  mocks.addComment.mockResolvedValue(mine);
  render();
  await flush();
  expect(markup()).toContain('No notes yet. Say hi.');
  textarea().onChange({ target: { value: '字'.repeat(450) } });
  expect(markup()).not.toContain('50 left');
  textarea().onChange({ target: { value: '字'.repeat(451) } });
  expect(markup()).toContain('49 left');
  send();
  await flush();
  expect(textarea().value).toBe('');
  expect(markup()).toContain('Blue');
  expect(markup()).toContain('Note sent');
  expect(button('Send').disabled).toBe(true);
});

it('ignores submit attempts for whitespace-only and over-limit drafts', async () => {
  render();
  await flush();
  for (const draft of ['', ' \n ', '字'.repeat(501)]) {
    textarea().onChange({ target: { value: draft } });
    expect(button('Send').disabled).toBe(true);
    send();
  }
  expect(markup()).toContain('1 over the limit');
  expect(mocks.addComment).not.toHaveBeenCalled();
});

it('refreshes after 30 seconds only while visible and preserves the draft', async () => {
  mocks.loadSocial.mockResolvedValueOnce(empty).mockResolvedValue({ comments: [other], reactions: [] });
  render();
  await flush();
  expect(mocks.loadSocial).toHaveBeenCalledTimes(1);
  textarea().onChange({ target: { value: 'Still deciding' } });
  await vi.advanceTimersByTimeAsync(29_999);
  expect(mocks.loadSocial).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.loadSocial).toHaveBeenCalledTimes(2);
  expect(markup()).toContain(other.body);
  expect(textarea().value).toBe('Still deciding');
  visibility.visibilityState = 'hidden';
  await vi.advanceTimersByTimeAsync(30_000);
  expect(mocks.loadSocial).toHaveBeenCalledTimes(2);
  expect(textarea().value).toBe('Still deciding');
});

it('discards a pending poll response that started before a write', async () => {
  let finishPoll!: (data: SocialData) => void;
  mocks.loadSocial.mockResolvedValueOnce(empty).mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve; }));
  mocks.addComment.mockResolvedValue(mine);
  render();
  await flush();
  await vi.advanceTimersByTimeAsync(30_000);
  textarea().onChange({ target: { value: mine.body } });
  send();
  await flush();
  finishPoll(empty);
  await flush();
  expect(markup()).toContain('Blue');
});

it.each(['slow', 'failed'])('offers a retry when the notes request is %s', async outcome => {
  if (outcome === 'slow') mocks.loadSocial.mockImplementationOnce(() => new Promise(() => {}));
  else mocks.loadSocial.mockRejectedValueOnce(new Error('Connection lost'));
  mocks.loadSocial.mockResolvedValueOnce({ comments: [other], reactions: [] });
  expect(markup()).toContain('aria-busy="true"');
  if (outcome === 'slow') {
    await vi.advanceTimersByTimeAsync(10_001);
    expect(markup()).toContain('Notes are taking longer than usual.');
  } else {
    await flush();
    expect(markup()).toContain('Could not load notes and reactions.');
  }
  button('Try again').onClick();
  render();
  await flush();
  expect(markup()).toContain('Looks nice');
  expect(markup()).not.toContain('Try again');
});
