import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountGuard } from './App';
import { TripListPage, TripRoute } from './components/Trips';
import { TripEntryForm, TripForm } from './components/trips/TripForms';
import * as offlineTrips from './context/OfflineTripsContext';
import { OfflineTripsProvider, useOfflineTrips } from './context/OfflineTripsContext';
import { signOut } from './lib/account';
import { readCachedAccount, readCachedTrips, saveCachedAccount, saveCachedTrips } from './lib/offline-cache';
import { offlineFallbackDelay } from './lib/offline-network';
import type { Profile, Trip, TripEntry } from './lib/types';
import { Notebook } from './components/Notebook';
import { ConfirmDelete } from './components/ShoppingForms';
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
  storedSessionUserId: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
  loadMember: vi.fn(),
  loadProfiles: vi.fn(),
  listTrips: vi.fn(),
  listEntries: vi.fn(),
  updateTrip: vi.fn(),
  findTrip: vi.fn(),
  deleteRow: vi.fn(),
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
    useCallback(callback: () => unknown, deps: readonly unknown[]) {
      const scope = hooks.scope;
      if (!scope) return react.useCallback(callback, deps);
      const index = hooks.index++;
      const previous = scope.slots[index] as { callback: typeof callback; deps: typeof deps } | undefined;
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return previous.callback;
      scope.slots[index] = { callback, deps };
      return callback;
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
  storedSessionUserId: mocks.storedSessionUserId,
  supabase: {
    auth: { getSession: mocks.getSession, onAuthStateChange: mocks.onAuthStateChange, signOut: mocks.signOut },
    from: (table: string) => ({
      update: mocks.updateTrip,
      delete: mocks.deleteRow,
      select: () => {
        if (table === 'trips') return { order: () => ({ limit: mocks.listTrips }), eq: () => ({ maybeSingle: mocks.findTrip }) };
        if (table === 'trip_entries') return { order: () => ({ limit: () => ({ eq: (_column: string, id: string) => mocks.listEntries(id) }) }) };
        if (table === 'profiles') return mocks.loadProfiles();
        return { eq: () => ({ maybeSingle: mocks.loadMember }) };
      },
    }),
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
let tripScope: HookScope;
function renderWithHooks<T extends ReactNode>(component: () => T, currentScope = scope) {
  hooks.scope = currentScope;
  hooks.index = 0;
  try {
    return component();
  } finally {
    hooks.scope = null;
    for (const effect of hooks.pending.splice(0)) effect();
  }
}
function authView(pathname = '/') {
  const tree = renderWithHooks(() => AuthProvider({ children: <AccountGuard /> }));
  if (!isValidElement<{ value: { state: typeof initialAuth; retry: () => void } }>(tree)) throw new Error('Expected the auth provider');
  return { ...tree.props.value, html: renderToStaticMarkup(<MemoryRouter initialEntries={[pathname]}>{tree}</MemoryRouter>) };
}
function notebookView(pathname = '/shopping/partner') {
  let tree: ReactNode;
  function NotebookProbe() {
    tree = renderWithHooks(Notebook);
    return tree;
  }
  const html = renderToStaticMarkup(<MemoryRouter initialEntries={[pathname]}><AuthContext.Provider value={{
    state: {
      ...initialAuth, loading: false, member: true, userId: 'a',
      profile: { user_id: 'a', display_name: 'Alex', animal: 'bunny', color: '#E9A6AF', created_at: '' },
    },
    retry: vi.fn(),
    setProfile: vi.fn(),
  }}><Routes><Route path="/shopping/*" element={<NotebookProbe />} /></Routes></AuthContext.Provider></MemoryRouter>);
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
  tripScope = { slots: [], effects: [] };
  mocks.storedSessionUserId.mockReturnValue(null);
  mocks.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.loadSocial.mockResolvedValue({ comments: [], reactions: [] });
});
afterEach(() => {
  for (const effect of [...scope.effects, ...tripScope.effects]) effect?.cleanup?.();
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

it.each(['session', 'account'])('keeps the session when loading the %s fails over the network', async source => {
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
  if (source === 'session') {
    expect(html).toContain('<p role="alert">Network unavailable</p>');
    expect(html).toContain('Try again');
  } else {
    expect(html).toContain('>Offline</p>');
    expect(html).not.toContain('role="alert"');
  }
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

it.each(['session', 'account'])('offers recovery while the %s is still pending after 10 seconds', async source => {
  if (source === 'session') {
    mocks.getSession.mockImplementationOnce(() => new Promise(() => {}));
  } else {
    mocks.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'a' } } }, error: null });
    mocks.loadMember.mockImplementationOnce(() => new Promise(() => {}));
  }
  mocks.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
  expect(authView().html).toContain('aria-busy="true"');
  await vi.advanceTimersByTimeAsync(9_999);
  expect(authView().html).not.toContain('This is taking longer than usual.');
  await vi.advanceTimersByTimeAsync(2);
  const slow = authView();
  expect(slow.html).toContain('This is taking longer than usual.');
  expect(slow.html).toContain('Try again');
  slow.retry();
  authView();
  await flush();
  expect(authView().html).toContain('Log in');
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['/shopping/partner', '/shopping/items/missing'])('shows a busy skeleton and can retry a failed notebook load at %s', async pathname => {
  mocks.loadNotebook.mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce(emptyNotebook);
  expect(notebookView(pathname).html).toContain('aria-busy="true"');
  await flush();
  const failed = notebookView(pathname);
  expect(failed.html).toContain('Could not load your wishes.');
  expect(failed.html).not.toContain('aria-busy="true"');
  button(failed.tree, 'Try again')!.onClick();
  expect(notebookView(pathname).html).toContain('aria-busy="true"');
  await flush();
  expect(notebookView(pathname).html).not.toContain('Could not load your wishes.');
  expect(mocks.loadNotebook).toHaveBeenCalledTimes(2);
});

it('shows the detail skeleton while the route code loads and then displays the wish', async () => {
  mocks.loadNotebook.mockResolvedValueOnce({
    ...emptyNotebook,
    lists: [{ id: 'list', name: 'Activity', created_by: 'a', created_at: '', fx_cny_per_usd: 7, default_tax_rate: 8 }],
    items: [{
      id: 'wish', list_id: 'list', owner_id: 'a', name: 'Desk lamp', status: 'want', priority: 'want', quantity: 1,
      notes: null, chosen_option_id: null, main_photo_id: null, actual_amount: null, actual_currency: null,
      coupon_code: null, deadline: null, created_at: '', updated_at: '',
    }],
  });
  const route = '/shopping/items/wish';
  notebookView(route);
  await flush();
  const pending = notebookView(route).html;
  expect(pending).toContain('Loading wish details…');
  expect(pending).toContain('aria-busy="true"');
  await import('./components/ItemDetail');
  await flush();
  const loaded = notebookView(route).html;
  expect(loaded).toContain('Desk lamp');
  expect(loaded).not.toContain('Loading wish details…');
});

const alex: Profile = { user_id: 'a', display_name: 'Alex', animal: 'bunny', color: '#E9A6AF', created_at: '2026-12-15T08:30:00Z' };
const bob: Profile = { ...alex, user_id: 'b', display_name: 'Bob' };
const trip: Trip = { id: 'mountain', name: 'Mountain trip', start_date: '2026-12-19', end_date: '2026-12-20', budget_usd: 100,
  created_by: 'a', created_at: '2026-12-15T08:30:00Z' };
const stay: TripEntry = { id: 'cabin', trip_id: trip.id, title: 'Cabin', day_number: 1, end_day_number: 2,
  is_stay: true, time: null, address: '42 Mountain Road', notes: 'Key under mat', link: null, cost_usd: 80,
  created_by: 'b', created_at: trip.created_at, updated_at: trip.created_at };
const destination = `/trips/${trip.id}`;

function offlineStorage() {
  vi.setSystemTime(new Date(2026, 11, 19, 8, 30));
  const values = new Map<string, string>();
  const storage = {
    get length() { return values.size; },
    key: (i: number) => Array.from(values.keys())[i] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: (key: string) => { values.delete(key); },
  };
  vi.stubGlobal('localStorage', storage);
  return storage;
}
function seedOffline() {
  saveCachedAccount('a', { member: true, profile: alex, partner: bob });
  saveCachedTrips('a', [{ trip, entries: [stay] }]);
}
function signedIn() {
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'a' } } }, error: null });
  mocks.loadMember.mockResolvedValue({ data: { user_id: 'a' }, error: null });
  mocks.loadProfiles.mockResolvedValue({ data: [alex, bob], error: null });
}

it('shows Offline on a cold launch without a cache or network', () => {
  offlineStorage();
  vi.stubGlobal('navigator', { onLine: false });
  authView(destination);
  const { html } = authView(destination);
  expect(html).toContain('>Offline</p>');
  expect(html).not.toMatch(/Log in|role="alert"|Mountain trip/);
  expect(mocks.loadMember).not.toHaveBeenCalled();
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it('opens a cached trip and its stay from a cold offline launch', () => {
  offlineStorage();
  seedOffline();
  mocks.storedSessionUserId.mockReturnValue('a');
  vi.stubGlobal('navigator', { onLine: false });
  authView(destination);
  const { html, state } = authView(destination);
  expect(state).toMatchObject({ userId: 'a', profile: alex, partner: bob, offline: true });
  expect(html).toContain('Offline · saved Dec 19, 8:30 AM');
  for (const content of ['Mountain trip', 'Cabin', '42 Mountain Road', 'Key under mat', '$80', 'Directions']) expect(html).toContain(content);
  expect(html).not.toMatch(/\+ Add|Trip settings|>Edit<|Offline ready|Log in/);
  expect(authView('/shopping').html).toContain('Shopping is unavailable offline.');
  expect(mocks.listTrips).not.toHaveBeenCalled();
});

it('uses the stored identity after retryable expired-token refresh failure, even when navigator reports online', async () => {
  offlineStorage();
  seedOffline();
  vi.stubGlobal('navigator', { onLine: true });
  mocks.storedSessionUserId.mockReturnValue('a');
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' } });
  authView(destination);
  // The SDK's null INITIAL_SESSION does not mean the underlying browser session was removed.
  mocks.onAuthStateChange.mock.calls[0][0]('INITIAL_SESSION', null);
  await flush();
  expect(authView(destination).html).toContain('Cabin');
  expect(mocks.signOut).not.toHaveBeenCalled();
  expect(readCachedAccount('a')?.profile).toEqual(alex);
  expect(readCachedTrips('a')?.data[0].entries).toEqual([stay]);
});

it('preserves the session if an anonymous PostgREST response follows a transient token refresh failure', async () => {
  offlineStorage();
  seedOffline();
  signedIn();
  mocks.loadMember.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied' }, status: 401 });
  mocks.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'a' } } }, error: null })
    .mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0 } });
  authView(destination);
  await flush();
  expect(authView(destination).html).toContain('Cabin');
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it('uses a cached account during a slow request and applies the late server response', async () => {
  offlineStorage();
  seedOffline();
  signedIn();
  let finish!: (result: unknown) => void;
  mocks.loadProfiles.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  authView(destination);
  await vi.advanceTimersByTimeAsync(offlineFallbackDelay);
  expect(authView(destination).html).toContain('Cabin');
  finish({ data: [{ ...alex, display_name: 'Updated Alex' }, bob], error: null });
  await flush();
  expect(authView(destination).state).toMatchObject({ profile: { display_name: 'Updated Alex' }, partner: bob });
  expect(authView(destination).state.offline).toBeFalsy();
});

it('treats malformed account and trip storage as a cache miss', () => {
  const storage = offlineStorage();
  seedOffline();
  mocks.storedSessionUserId.mockReturnValue('a');
  vi.stubGlobal('navigator', { onLine: false });
  storage.setItem('couple-lab:offline:trips:a', '{');
  authView(destination);
  expect(authView(destination).html).not.toMatch(/Cabin|Offline · saved/);
  storage.setItem('couple-lab:offline:account:a', JSON.stringify({ version: 1, userId: 'a', savedAt: Date.now(), data: { member: true, profile: bob, partner: null } }));
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedTrips('a')).toBeNull();
});

it('denies another identity and purges a cached member when the server reports nonmembership', async () => {
  offlineStorage();
  seedOffline();
  signedIn();
  mocks.loadMember.mockResolvedValueOnce({ data: null, error: null });
  expect(readCachedAccount('b')).toBeNull();
  expect(readCachedTrips('b')).toBeNull();
  authView(destination);
  await flush();
  expect(authView(destination).html).toContain('Ask the notebook owner');
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedTrips('a')).toBeNull();
});

it('clears every user’s data on explicit offline logout and preserves unrelated local storage', async () => {
  const storage = offlineStorage();
  seedOffline();
  saveCachedAccount('b', { member: true, profile: bob, partner: alex });
  storage.setItem('shopping-preference', 'all');
  vi.stubGlobal('navigator', { onLine: false });
  mocks.signOut.mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', status: 0 } });
  await signOut();
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedAccount('b')).toBeNull();
  expect(readCachedTrips('a')).toBeNull();
  expect(storage.getItem('shopping-preference')).toBe('all');
});

it('purges cached data immediately after a server-rejected credential', async () => {
  offlineStorage();
  seedOffline();
  mocks.storedSessionUserId.mockReturnValue('a');
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: { status: 400, code: 'refresh_token_not_found' } });
  authView(destination);
  await flush();
  expect(authView(destination).html).toContain('Log in');
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedTrips('a')).toBeNull();
});

function tripsView(pathname = '/', content?: ReactNode) {
  const children = content ?? <Routes>
    <Route path="/" element={<p>Home</p>} />
    <Route path="/trips/:id" element={<TripRoute userId="a" />} />
  </Routes>;
  const state = tripsViewAuth;
  function Probe() { return renderWithHooks(() => OfflineTripsProvider({ userId: 'a', children }), tripScope); }
  return renderToStaticMarkup(<MemoryRouter initialEntries={[pathname]}><AuthContext.Provider value={{ state, retry: vi.fn(), setProfile: vi.fn() }}>
    <Probe />
  </AuthContext.Provider></MemoryRouter>);
}
const tripsViewAuth = { ...initialAuth, loading: false, member: true, userId: 'a', profile: alex, partner: bob };

it('prefetches all unfinished trips and their entries from home, then replaces a slow cached read', async () => {
  offlineStorage();
  seedOffline();
  const fresh = { ...trip, name: 'Updated mountain trip' };
  const river = { ...trip, id: 'river', name: 'River trip' };
  const ended = { ...trip, id: 'old', start_date: '2026-12-10', end_date: '2026-12-11' };
  let finish!: (result: unknown) => void;
  mocks.listTrips.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  mocks.listEntries.mockImplementation(id => Promise.resolve({ data: id === trip.id ? [stay] : [], error: null }));
  expect(tripsView()).toContain('Home');
  await vi.advanceTimersByTimeAsync(offlineFallbackDelay);
  const cached = tripsView(destination);
  expect(cached).toContain('Cabin');
  expect(cached).toContain('Offline · saved Dec 19, 8:30 AM');
  finish({ data: [fresh, river, ended], error: null });
  await flush();
  expect(mocks.listEntries.mock.calls).toEqual([['river'], [trip.id]]);
  expect(tripsView(destination)).toContain(fresh.name);
  expect(tripsView(destination)).not.toContain('Offline · saved');
  expect(readCachedTrips('a')?.data).toEqual([{ trip: river, entries: [] }, { trip: fresh, entries: [stay] }]);
});

it('requires both a verified data readback and an activated controlling worker for Offline ready', async () => {
  const storage = offlineStorage();
  saveCachedAccount('a', { member: true, profile: alex, partner: bob });
  const controller = Object.assign(new EventTarget(), { state: 'activated' });
  const worker = Object.assign(new EventTarget(), { controller: null as typeof controller | null, ready: Promise.resolve({ active: controller }) });
  vi.stubGlobal('navigator', { onLine: true, serviceWorker: worker });
  mocks.listTrips.mockResolvedValue({ data: [trip], error: null });
  mocks.listEntries.mockResolvedValue({ data: [stay], error: null });
  storage.setItem.mockImplementationOnce(() => {});
  tripsView(destination);
  await flush();
  expect(tripsView(destination)).toContain('Not saved for offline');
  worker.controller = controller;
  worker.dispatchEvent(new Event('controllerchange'));
  expect(tripsView(destination)).toContain('Not saved for offline');
  expect(readCachedTrips('a')).toBeNull();
  for (const effect of tripScope.effects) effect?.cleanup?.();
  tripScope = { slots: [], effects: [] };
  worker.controller = null;
  tripsView(destination);
  await flush();
  expect(readCachedTrips('a')?.data[0].trip).toEqual(trip);
  expect(tripsView(destination)).toContain('Not saved for offline');
  worker.controller = controller;
  worker.dispatchEvent(new Event('controllerchange'));
  expect(tripsView(destination)).toContain('✓ Offline ready');
});

it('blocks an already-open trip form even if its old submit handler runs after disconnection', async () => {
  const connection = { onLine: true };
  vi.stubGlobal('navigator', connection);
  const rendered: { editor?: ReactNode } = {};
  const onSaved = vi.fn();
  function Editor() {
    rendered.editor = renderWithHooks(() => TripForm({ userId: 'a', trip, onClose: vi.fn(), onSaved }));
    return rendered.editor;
  }
  renderToStaticMarkup(<Editor />);
  const open = rendered.editor;
  if (!isValidElement<{ children: ReactNode }>(open) || !isValidElement<{ onSubmit: (event: unknown) => void }>(open.props.children)) {
    throw new Error('Expected an open trip form');
  }
  const submit = open.props.children.props.onSubmit;
  const event = { preventDefault: vi.fn() };
  connection.onLine = false;
  submit(event);
  await flush();
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(onSaved).not.toHaveBeenCalled();
  expect(mocks.findTrip).not.toHaveBeenCalled();
  expect(mocks.updateTrip).not.toHaveBeenCalled();
  // With the same form and valid input, the connected submission reaches the API.
  mocks.findTrip.mockResolvedValue({ data: trip, error: null });
  connection.onLine = true;
  submit(event);
  await flush();
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(trip);
});


it('shows the connection failure inside the trip editor, keeps the draft, and lets it save after recovery', async () => {
  offlineStorage();
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  const saved = { ...trip, name: 'Cabin weekend' };
  mocks.listTrips.mockResolvedValue({ data: [trip], error: null });
  mocks.listEntries.mockResolvedValue({ data: [], error: null });
  mocks.updateTrip.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: mocks.findTrip }) }) });
  mocks.findTrip.mockResolvedValueOnce({ data: null, error: { code: '', message: 'Failed to fetch' }, status: 0 })
    .mockResolvedValueOnce({ data: saved, error: null });
  const onSaved = vi.fn();
  const form: { tree?: ReactNode } = {};
  function Editor() {
    form.tree = renderWithHooks(() => TripForm({ trip, userId: 'a', onClose: vi.fn(), onSaved }));
    return form.tree;
  }
  const view = () => tripsView('/', <Editor />);
  view();
  await flush();
  view();
  const input = findElement<{ onChange: (event: unknown) => void }>(form.tree, 'input');
  input.onChange({ target: { value: saved.name } });
  view();
  const submit = () => findElement<{ onSubmit: (event: unknown) => void }>(form.tree, 'form').onSubmit({ preventDefault: vi.fn() });
  submit();
  await flush();
  const offline = view();
  expect(offline).toMatch(/<dialog[^>]*>[\s\S]*No connection\. Change not saved\.[\s\S]*<\/dialog>/);
  expect(offline).toContain('value="Cabin weekend"');
  expect(offline).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
  expect(onSaved).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(15_000);
  view();
  await flush();
  view();
  submit();
  await flush();
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved);
});

function findElement<Props>(tree: ReactNode, tag: string | typeof ConfirmDelete): Props {
  function find(node: ReactNode): Props | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<Props & { children?: ReactNode }>(child)) continue;
      if (child.type === tag) return child.props;
      const nested = find(child.props.children);
      if (nested) return nested;
    }
  }
  const props = find(tree);
  if (!props) throw new Error(`Expected ${typeof tag === 'string' ? tag : tag.name}`);
  return props;
}

it('keeps membership and offline data when getSession succeeds after an anonymous 401', async () => {
  offlineStorage();
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  seedOffline();
  signedIn();
  mocks.loadMember.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'permission denied' }, status: 401 });
  authView(destination);
  await flush();
  expect(authView(destination).html).toContain('Cabin');
  expect(mocks.signOut).not.toHaveBeenCalled();
  expect(readCachedAccount('a')?.profile).toEqual(alex);
  expect(readCachedTrips('a')?.data[0].trip).toEqual(trip);
  expect(mocks.getSession).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(authView(destination).state.offline).toBeFalsy();
});

it.each(['/shopping', '/profile'])('keeps %s available while only Trips is slow', async pathname => {
  offlineStorage();
  seedOffline();
  signedIn();
  mocks.listTrips.mockImplementation(() => new Promise(() => {}));
  const realProvider = offlineTrips.OfflineTripsProvider;
  const provider = vi.spyOn(offlineTrips, 'OfflineTripsProvider').mockImplementation(props =>
    renderWithHooks(() => realProvider(props), tripScope));
  function expectAvailable(html: string) {
    if (pathname === '/shopping') {
      expect(html).toContain('Loading wishes…');
      expect(html).not.toContain('Shopping is unavailable offline.');
    } else {
      expect(html).toMatch(/<button(?:(?! disabled=)[^>])*>Save profile<\/button>/);
    }
    expect(html).not.toContain('Offline · saved');
  }
  try {
    authView(pathname);
    await flush();
    expectAvailable(authView(pathname).html);
    await vi.advanceTimersByTimeAsync(offlineFallbackDelay);
    expectAvailable(authView(pathname).html);
  } finally {
    provider.mockRestore();
  }
});

it.each(['slow', 'failed'])('keeps ended trips in the loaded list when a refresh is %s', async mode => {
  offlineStorage();
  const ended = { ...trip, id: 'old', name: 'Past cabin trip', start_date: '2026-12-10', end_date: '2026-12-11' };
  mocks.listTrips.mockResolvedValueOnce({ data: [trip, ended], error: null });
  mocks.listEntries.mockResolvedValue({ data: [stay], error: null });
  if (mode === 'slow') mocks.listTrips.mockImplementation(() => new Promise(() => {}));
  else mocks.listTrips.mockResolvedValue({ data: null, error: { code: '', message: 'Failed to fetch' }, status: 0 });
  let reload!: () => void;
  function List() {
    reload = useOfflineTrips().reload;
    return <TripListPage userId="a" />;
  }
  const view = () => tripsView('/trips', <List />);
  view();
  await flush();
  expect(view()).toContain(ended.name);
  expect(readCachedTrips('a')?.data.map(row => row.trip.id)).toEqual([trip.id]);
  reload();
  view();
  await vi.advanceTimersByTimeAsync(offlineFallbackDelay);
  const html = view();
  expect(html).toContain('Offline · saved');
  expect(html).toContain(trip.name);
  expect(html).toContain(ended.name);
});


it('shows a connection error inside the entry editor when deletion fails and allows retry', async () => {
  offlineStorage();
  mocks.listTrips.mockResolvedValue({ data: [trip], error: null });
  mocks.listEntries.mockResolvedValue({ data: [stay], error: null });
  const deleted = vi.fn().mockResolvedValueOnce({ data: null, error: { code: '', message: 'Failed to fetch' }, status: 0 })
    .mockResolvedValueOnce({ data: { id: stay.id }, error: null });
  const match = { eq: () => match, select: () => ({ maybeSingle: deleted }) };
  mocks.deleteRow.mockReturnValue(match);
  const onDeleted = vi.fn();
  let reload!: () => void;
  let tree: ReactNode;
  function Editor() {
    reload = useOfflineTrips().reload;
    tree = renderWithHooks(() => TripEntryForm({ trip, entry: stay, userId: 'a', onClose: vi.fn(), onSaved: vi.fn(), onDeleted }));
    return tree;
  }
  const view = () => tripsView(destination, <Editor />);
  const confirm = () => findElement<{ onDelete: () => void }>(tree, ConfirmDelete).onDelete();
  view();
  await flush();
  view();
  confirm();
  await flush();
  expect(view()).toMatch(/<dialog[^>]*>[\s\S]*No connection\. Change not saved\.[\s\S]*<\/dialog>/);
  expect(onDeleted).not.toHaveBeenCalled();
  reload();
  view();
  await flush();
  view();
  confirm();
  await flush();
  expect(onDeleted).toHaveBeenCalledExactlyOnceWith(stay);
});
