import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountGuard } from './App';
import { Notebook } from './components/Notebook';
import { AuthContext, AuthProvider, initialAuth } from './context/AuthContext';
import type { NotebookData } from './lib/shopping';

type Effect = () => void | (() => void);
type HookScope = {
  slots: unknown[];
  effects: Array<{ deps: readonly unknown[]; cleanup?: () => void }>;
};
const hooks = vi.hoisted(() => ({
  scope: null as HookScope | null,
  index: 0,
  pending: [] as Array<() => void>,
}));
const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
  loadMember: vi.fn(),
  loadProfiles: vi.fn(),
  loadNotebook: vi.fn(),
  loadSocial: vi.fn(),
}));

// Drive the real effects and handlers in the Node test environment.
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
vi.mock('./lib/supabase', () => ({
  supabase: {
    auth: { getSession: mocks.getSession, onAuthStateChange: mocks.onAuthStateChange, signOut: mocks.signOut },
    from: (table: string) => ({ select: () => table === 'profiles' ? mocks.loadProfiles() : { eq: () => ({ maybeSingle: mocks.loadMember }) } }),
  },
}));
vi.mock('./lib/shopping', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/shopping')>(),
  loadNotebook: mocks.loadNotebook,
}));
vi.mock('./lib/social', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/social')>(),
  loadSocial: mocks.loadSocial,
}));

let scope: HookScope;
function renderWithHooks(component: () => ReactNode) {
  hooks.scope = scope;
  hooks.index = 0;
  try {
    return component();
  } finally {
    hooks.scope = null;
    for (const effect of hooks.pending.splice(0)) effect();
  }
}
function authView() {
  const tree = renderWithHooks(() => AuthProvider({ children: <AccountGuard /> }));
  if (!isValidElement<{ value: { state: typeof initialAuth } }>(tree)) throw new Error('Expected the auth provider');
  return { state: tree.props.value.state, html: renderToStaticMarkup(<MemoryRouter>{tree}</MemoryRouter>) };
}
function notebookView() {
  let tree: ReactNode;
  function NotebookProbe() {
    tree = renderWithHooks(Notebook);
    return tree;
  }
  const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/partner']}><AuthContext.Provider value={{
    state: { ...initialAuth, loading: false, member: true, userId: 'a' },
    retry: vi.fn(),
    setProfile: vi.fn(),
  }}><NotebookProbe /></AuthContext.Provider></MemoryRouter>);
  return { html, tree };
}
function button(tree: ReactNode, label: string): { onClick: () => void } | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(child)) continue;
    if (child.type === 'button' && child.props.children === label) return child.props;
    const found = button(child.props.children, label);
    if (found) return found;
  }
}
const emptyNotebook: NotebookData = { lists: [], budgets: [], items: [], options: [], photos: [] };
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  scope = { slots: [], effects: [] };
  mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.loadSocial.mockResolvedValue({ comments: [], reactions: [] });
});
afterEach(() => {
  for (const effect of scope.effects) effect?.cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['resolves', 'rejects', 'stays pending'])('shows login after an invalid refresh token when local sign-out %s', async outcome => {
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: new Error('Invalid Refresh Token: Refresh Token Not Found') });
  if (outcome === 'rejects') mocks.signOut.mockRejectedValue(new Error('Sign-out failed'));
  if (outcome === 'stays pending') mocks.signOut.mockImplementation(() => new Promise(() => {}));
  expect(authView().html).toContain('Opening your notebook…');
  await flush();
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  const { state, html } = authView();
  expect(state).toMatchObject({ userId: null, loading: false, error: '' });
  expect(html).toContain('Log in');
  expect(html).not.toContain('role="alert"');
});

it.each([
  { status: 403, error: { message: 'JWT expired', code: 'PGRST301' } },
  { status: 401, error: { message: 'Account request failed' } },
])('shows login when loading the account returns %j', async result => {
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'a' } } }, error: null });
  mocks.loadMember.mockResolvedValue({ data: null, ...result });
  authView();
  await flush();
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  expect(authView().html).toContain('Log in');
});

it.each(['session', 'account'])('shows the network error and retry when loading the %s fails', async source => {
  const error = new Error('Network unavailable');
  if (source === 'session') {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error });
  } else {
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'a' } } }, error: null });
    mocks.loadMember.mockRejectedValue(error);
  }
  authView();
  await flush();
  const { html } = authView();
  expect(html).toContain('<p role="alert">Network unavailable</p>');
  expect(html).toContain('Try again');
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it.each(['SIGNED_IN', 'TOKEN_REFRESHED'])('keeps the loaded account visible during a same-user %s refresh', async event => {
  const session = { user: { id: 'a' } };
  const profile = { user_id: 'a', display_name: 'Alex', animal: 'bunny', color: '#E9A6AF' };
  const member = { data: { user_id: 'a' }, error: null };
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
  mocks.loadMember.mockResolvedValue(member);
  mocks.loadProfiles.mockResolvedValue({ data: [profile], error: null });
  authView();
  await flush();
  expect(authView().state).toMatchObject({ loading: false, profile });

  let rejectRefresh!: (error: Error) => void;
  mocks.loadMember.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRefresh = reject; }));
  const notify = mocks.onAuthStateChange.mock.calls[0][0];
  notify(event, session);
  await flush();
  expect(mocks.loadMember).toHaveBeenCalledTimes(2);
  expect(authView().state).toMatchObject({ loading: false, profile });
  expect(authView().html).not.toContain('Opening your notebook…');

  rejectRefresh(new Error('Network unavailable'));
  await flush();
  expect(authView().state).toMatchObject({ loading: false, profile, error: '' });
});

it('offers recovery after 10 seconds and removes it when the wishes arrive', async () => {
  let finish!: (data: NotebookData) => void;
  mocks.loadNotebook.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  expect(notebookView().html).toContain('Loading wishes…');
  await vi.advanceTimersByTimeAsync(9_999);
  expect(notebookView().html).toContain('Loading wishes…');
  await vi.advanceTimersByTimeAsync(1);
  const slow = notebookView();
  expect(slow.html).toContain('This is taking longer than usual.');
  expect(slow.html).not.toContain('Loading wishes…');
  expect(button(slow.tree, 'Try again')).toBeDefined();
  expect(button(slow.tree, 'Log in again')).toBeDefined();

  finish(emptyNotebook);
  await flush();
  const loaded = notebookView().html;
  expect(loaded).toContain('No activity yet.');
  expect(loaded).not.toContain('This is taking longer than usual.');
  expect(loaded).not.toContain('Try again');
  expect(loaded).not.toContain('Log in again');
});

it('refreshes notebook data on tab return while keeping the current view visible', async () => {
  const tab = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  vi.stubGlobal('document', tab);
  let finishRefresh!: (data: NotebookData) => void;
  mocks.loadNotebook.mockResolvedValueOnce(emptyNotebook)
    .mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
  notebookView();
  await flush();
  expect(notebookView().html).toContain('No activity yet.');

  tab.visibilityState = 'visible';
  tab.dispatchEvent(new Event('visibilitychange'));
  await flush();
  expect(mocks.loadNotebook).toHaveBeenCalledTimes(2);
  const pending = notebookView().html;
  expect(pending).toContain('No activity yet.');
  expect(pending).not.toContain('Loading wishes…');

  finishRefresh({ ...emptyNotebook, lists: [{
    id: 'fresh', name: 'Fresh activity', created_by: 'a', created_at: '', fx_cny_per_usd: 7, default_tax_rate: 8,
  }] });
  await flush();
  expect(notebookView().html).toContain('Fresh activity');
});

it('starts a new load and ignores the earlier request after trying again', async () => {
  let fail!: (error: Error) => void;
  mocks.loadNotebook.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
    .mockResolvedValueOnce(emptyNotebook);
  notebookView();
  await vi.advanceTimersByTimeAsync(10_000);
  button(notebookView().tree, 'Try again')!.onClick();
  expect(notebookView().html).toContain('Loading wishes…');
  fail(new Error('Earlier load failed'));
  await flush();
  expect(mocks.loadNotebook).toHaveBeenCalledTimes(2);
  expect(notebookView().html).toContain('No activity yet.');
  expect(vi.getTimerCount()).toBe(0);
});

it('signs out locally from the slow-loading view', async () => {
  mocks.loadNotebook.mockImplementation(() => new Promise(() => {}));
  notebookView();
  await vi.advanceTimersByTimeAsync(10_000);
  button(notebookView().tree, 'Log in again')!.onClick();
  await flush();
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
});

it('clears the loading timer on unmount', () => {
  mocks.loadNotebook.mockImplementation(() => new Promise(() => {}));
  notebookView();
  expect(vi.getTimerCount()).toBe(1);
  for (const effect of scope.effects) effect?.cleanup?.();
  scope.effects = [];
  expect(vi.getTimerCount()).toBe(0);
});
