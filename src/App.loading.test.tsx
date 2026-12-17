import { Children, isValidElement, type ComponentProps, type JSXElementConstructor, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App, { AccountGuard } from './App';
import * as authSpike from './components/AuthSpike';
import { TripListPage, TripPage, TripRoute } from './components/Trips';
import { TripEntryForm, TripForm } from './components/trips/TripForms';
import { Choices, TripCheck, TripListEditor, TripPacking, TripQuickAdd } from './components/trips/TripLists';
import * as offlineTrips from './context/OfflineTripsContext';
import { OfflineTripsProvider, useOfflineTrips } from './context/OfflineTripsContext';
import { signOut } from './lib/account';
import { readCachedAccount, readCachedTrips, saveCachedAccount, saveCachedTrips } from './lib/offline-cache';
import { offlineFallbackDelay } from './lib/offline-network';
import { tickTripPackingItem } from './lib/trip-lists-api';
import { emptyTripLists, setPackingCheck, upsertTripRow, type TripLists } from './lib/trip-lists';
import type { Profile, Trip, TripEntry, TripPackingItem } from './lib/types';
import * as notebook from './components/Notebook';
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
  listTripRows: vi.fn(),
  editPacking: vi.fn(),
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
    rpc: mocks.editPacking,
    from: (table: string) => ({
      update: mocks.updateTrip,
      delete: mocks.deleteRow,
      select: () => {
        if (table === 'trips') return { order: () => ({ limit: mocks.listTrips }), eq: () => ({ maybeSingle: mocks.findTrip }) };
        if (table === 'trip_entries') return { order: () => ({ limit: () => ({ eq: (_column: string, id: string) => mocks.listEntries(id) }) }) };
        if (['trip_todos', 'trip_packing_items', 'trip_expenses'].includes(table)) return {
          in: (_column: string, ids: string[]) => ({ order: () => ({ limit: () => mocks.listTripRows(table, ids) }) }),
        };
        if (table === 'profiles') return { in: mocks.loadProfiles };
        if (table === 'spaces') return { eq: () => ({ maybeSingle: async () => ({ data: { name: 'Space A' }, error: null }) }) };
        if (table === 'space_members') return {
          eq: (column: string) => column === 'user_id' ? { limit: mocks.loadMember } : {
            order: async () => ({ data: [{ user_id: 'a' }, { user_id: 'b' }], error: null }),
          },
        };
        throw new Error(`Unexpected table ${table}`);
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
  const realNotebook = notebook.Notebook;
  const probe = vi.spyOn(notebook, 'Notebook').mockImplementation(() => {
    tree = renderWithHooks(realNotebook);
    return tree;
  });
  try {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={[pathname]}><AuthContext.Provider value={{
      state: signedInAuth, retry: vi.fn(), setProfile: vi.fn(),
    }}><AccountGuard /></AuthContext.Provider></MemoryRouter>);
    return { html, tree };
  } finally {
    probe.mockRestore();
  }
}
function expectSectionSidebar(html: string, section: 'Shopping' | 'Trips') {
  const sidebars = html.match(/<nav class="section-sidebar".*?<\/nav>/g);
  expect(sidebars).toHaveLength(1);
  expect(sidebars?.[0]).toMatch(new RegExp(`<a aria-current="page" class="active" href="/${section.toLowerCase()}"[^>]*>${section}</a>`));
  expect(sidebars?.[0].match(/aria-current="page"/g)).toHaveLength(1);
  expect(html.match(/aria-label="our little list home"/g)).toHaveLength(1);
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
  mocks.listTripRows.mockResolvedValue({ data: [], error: null });
  mocks.loadSocial.mockResolvedValue({ comments: [], reactions: [] });
});
afterEach(() => {
  for (const effect of [...scope.effects, ...tripScope.effects]) effect?.cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Google sign-in diagnostic', () => {
  afterEach(() => vi.restoreAllMocks());

  function openSpike(search = '', hash = '', pwa = false) {
    const location = new URL(`https://notebook.example/auth-spike${search}${hash}`);
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      location,
      matchMedia: vi.fn().mockReturnValue({ matches: false }),
      navigator: { standalone: pwa },
    }));
    let tree: ReactNode;
    const component = authSpike.AuthSpike;
    vi.spyOn(authSpike, 'AuthSpike').mockImplementation(() => {
      tree = renderWithHooks(component, tripScope);
      return tree;
    });
    return () => ({
      html: renderToStaticMarkup(<MemoryRouter initialEntries={[{ pathname: location.pathname, search, hash }]}><App /></MemoryRouter>),
      tree,
    });
  }

  it('opens the Google diagnostic when signed out and rereads the session on auth changes', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const view = openSpike();
    expect(view().html).toContain('Continue with Google');
    await flush();
    expect(view().html).toContain('Signed out');
    expect(view().html).toContain('<dt>Installed PWA</dt><dd>No</dd>');

    const session = { user: { id: 'guest', email: 'guest@example.test' } };
    mocks.getSession.mockResolvedValue({ data: { session }, error: null });
    mocks.onAuthStateChange.mock.calls[0][0]('SIGNED_IN', session);
    await flush();

    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(view().html).toContain('guest@example.test');
    button(view().tree, 'Sign out (local)')!.onClick();
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });

  it('shows the Google session email without requiring a space membership', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'guest', email: 'guest@example.test' } } }, error: null });
    mocks.loadMember.mockResolvedValue({ data: [], error: null });
    authView('/shopping');
    await flush();
    expect(authView('/shopping').html).toContain('This account isn&#x27;t on the list');
    mocks.loadMember.mockClear();

    const view = openSpike('?code=sample-code', '#access_token=sample-token', true);
    expect(view().html).toContain('Continue with Google');
    await flush();
    const { html } = view();
    expect(html).toContain('guest@example.test');
    expect(html).toContain('<dt>Installed PWA</dt><dd>Yes</dd>');
    expect(html).toContain('https://notebook.example/auth-spike?[redacted]#[redacted]');
    expect(html).not.toContain('sample-code');
    expect(html).not.toContain('sample-token');
    expect(mocks.loadMember).not.toHaveBeenCalled();
  });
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
  const member = { data: [{ space_id: 'space-a' }], error: null };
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
  expectSectionSidebar(failed.html, 'Shopping');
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
  expectSectionSidebar(pending, 'Shopping');
  await import('./components/ItemDetail');
  await flush();
  const loaded = notebookView(route).html;
  expect(loaded).toContain('Desk lamp');
  expect(loaded).not.toContain('Loading wish details…');
});

it.each([
  ['/shopping/items/missing', 'Item not found.'],
  ['/shopping/unknown', 'Page not found.'],
])('keeps the Shopping sidebar on %s', async (pathname, message) => {
  mocks.loadNotebook.mockResolvedValue({
    ...emptyNotebook,
    lists: [{ id: 'list', name: 'Activity', created_by: 'a', created_at: '', fx_cny_per_usd: 7, default_tax_rate: 8 }],
  });
  notebookView(pathname);
  await flush();
  const { html } = notebookView(pathname);
  expect(html).toContain(message);
  expectSectionSidebar(html, 'Shopping');
});

const alex: Profile = { user_id: 'a', display_name: 'Alex', animal: 'bunny', color: '#E9A6AF', created_at: '2026-12-15T08:30:00Z' };
const bob: Profile = { ...alex, user_id: 'b', display_name: 'Bob' };
const trip = { space_id: 'space-a', id: 'mountain', name: 'Mountain trip', start_date: '2026-12-19', end_date: '2026-12-20', budget_usd: 100,
  created_by: 'a', created_at: '2026-12-15T08:30:00Z' } satisfies Trip & { space_id: string };
const stay = { space_id: 'space-a', id: 'cabin', trip_id: trip.id, title: 'Cabin', day_number: 1, end_day_number: 2,
  is_stay: true, time: null, address: '42 Mountain Road', notes: 'Key under mat', link: null, cost_usd: 80,
  created_by: 'b', created_at: trip.created_at, updated_at: trip.created_at } satisfies TripEntry & { space_id: string };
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
  saveCachedAccount('a', { member: true, spaceId: 'space-a', spaceName: 'Space A', profile: alex, partner: bob });
  saveCachedTrips('a', 'space-a', [{ trip, entries: [stay] }]);
}
function signedIn() {
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'a' } } }, error: null });
  mocks.loadMember.mockResolvedValue({ data: [{ space_id: 'space-a' }], error: null });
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
  const storage = offlineStorage();
  seedOffline();
  storage.setItem('couple-lab:offline:trips:a:space-a', JSON.stringify({
    version: 2, userId: 'a', spaceId: 'space-a', savedAt: Date.now(),
    data: [{ trip, entries: [stay], lists: { ...emptyTripLists, packing: [{
      id: 'boots', trip_id: trip.id, created_by: 'a', created_at: trip.created_at,
      name: 'Boots', checks: [{ member_id: 'a', checked: true }],
    }] } }],
  }));
  mocks.storedSessionUserId.mockReturnValue('a');
  vi.stubGlobal('navigator', { onLine: false });
  authView(destination);
  const { html, state } = authView(destination);
  expect(state).toMatchObject({ userId: 'a', profile: alex, partner: bob, offline: true });
  expect(html).toContain('Offline · saved Dec 19, 8:30 AM');
  for (const content of ['Mountain trip', 'Cabin', '42 Mountain Road', 'Key under mat', '$80', 'Directions']) expect(html).toContain(content);
  expect(html).toMatch(/type="checkbox" aria-label="Boots · Me" disabled="" checked=""/);
  expect(html).toContain('<div class="trip-row-name">Boots</div>');
  expect(html).not.toMatch(/\+ Add|Trip settings|>Edit<|Offline ready|Log in/);
  expect(authView('/shopping').html).toContain('Shopping needs a connection.');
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
  expect(readCachedTrips('a', 'space-a')?.data[0].entries).toEqual([stay]);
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
  storage.setItem('couple-lab:offline:trips:a:space-a', '{');
  authView(destination);
  expect(authView(destination).html).not.toMatch(/Cabin|Offline · saved/);
  storage.setItem('couple-lab:offline:account:a:space-a', JSON.stringify({ version: 2, userId: 'a', spaceId: 'space-a', savedAt: Date.now(), data: { member: true, spaceId: 'space-a', spaceName: 'Space A', profile: bob, partner: null } }));
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedTrips('a', 'space-a')).toBeNull();
});

it('denies another identity and purges a cached member when the server reports nonmembership', async () => {
  offlineStorage();
  seedOffline();
  signedIn();
  mocks.loadMember.mockResolvedValueOnce({ data: [], error: null });
  expect(readCachedAccount('b')).toBeNull();
  expect(readCachedTrips('b', 'space-a')).toBeNull();
  authView(destination);
  await flush();
  expect(authView(destination).html).toContain('Ask the notebook owner');
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedTrips('a', 'space-a')).toBeNull();
});

it('purges a loaded account and trips when a refresh finds more than one space', async () => {
  offlineStorage();
  seedOffline();
  signedIn();
  authView(destination);
  await flush();
  expect(authView(destination).state).toMatchObject({ member: true, spaceId: 'space-a' });

  mocks.loadMember.mockResolvedValueOnce({ data: [{ space_id: 'space-a' }, { space_id: 'space-b' }], error: null });
  authView(destination).retry();
  authView(destination);
  await flush();

  expect(authView(destination).html).toContain('This account belongs to more than one space.');
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedTrips('a', 'space-a')).toBeNull();
});

it('clears every user’s data on explicit offline logout and preserves unrelated local storage', async () => {
  const storage = offlineStorage();
  seedOffline();
  saveCachedAccount('b', { member: true, spaceId: 'space-a', spaceName: 'Space A', profile: bob, partner: alex });
  storage.setItem('shopping-preference', 'all');
  vi.stubGlobal('navigator', { onLine: false });
  mocks.signOut.mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', status: 0 } });
  await signOut();
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  expect(readCachedAccount('a')).toBeNull();
  expect(readCachedAccount('b')).toBeNull();
  expect(readCachedTrips('a', 'space-a')).toBeNull();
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
  expect(readCachedTrips('a', 'space-a')).toBeNull();
});

function tripsView(pathname = '/', content?: ReactNode) {
  const children = content ?? <Routes>
    <Route path="/" element={<p>Home</p>} />
    <Route path="/trips/:id" element={<TripRoute userId="a" />} />
  </Routes>;
  const state = signedInAuth;
  function Probe() { return renderWithHooks(() => OfflineTripsProvider({ userId: 'a', spaceId: 'space-a', children }), tripScope); }
  return renderToStaticMarkup(<MemoryRouter initialEntries={[pathname]}><AuthContext.Provider value={{ state, retry: vi.fn(), setProfile: vi.fn() }}>
    <Probe />
  </AuthContext.Provider></MemoryRouter>);
}
const signedInAuth = { ...initialAuth, loading: false, member: true, userId: 'a', spaceId: 'space-a', spaceName: 'Space A', profile: alex, partner: bob };

it.each(['/shopping/partner', '/shopping/together', '/shopping/settings'])('highlights Shopping on %s while loading and after data arrives', async pathname => {
  mocks.loadNotebook.mockResolvedValue(emptyNotebook);
  const pending = notebookView(pathname).html;
  expect(pending).toContain('Loading wishes…');
  expectSectionSidebar(pending, 'Shopping');
  await flush();
  const loaded = notebookView(pathname).html;
  expect(loaded).not.toContain('Loading wishes…');
  expectSectionSidebar(loaded, 'Shopping');
});

it.each([
  ['/trips', 'Loading trips…', 'No trips yet.'],
  [destination, 'Loading trip…', 'Trip not found.'],
  ['/trips', 'Loading trips…', 'Trip read failed.'],
  [destination, 'Loading trip…', 'Trip read failed.'],
])('keeps the Trips sidebar on %s from %s to %s', async (pathname, loading, result) => {
  offlineStorage();
  signedIn();
  if (result === 'Trip read failed.') mocks.listTrips.mockRejectedValue(new Error(result));
  else mocks.listTrips.mockResolvedValue({ data: [], error: null });
  const realProvider = offlineTrips.OfflineTripsProvider;
  const provider = vi.spyOn(offlineTrips, 'OfflineTripsProvider').mockImplementation(props =>
    renderWithHooks(() => realProvider(props), tripScope));
  try {
    authView(pathname);
    await flush();
    const pending = authView(pathname).html;
    expect(pending).toContain(loading);
    expectSectionSidebar(pending, 'Trips');
    await flush();
    const settled = authView(pathname).html;
    expect(settled).toContain(result);
    expect(settled).not.toContain(loading);
    expectSectionSidebar(settled, 'Trips');
  } finally {
    provider.mockRestore();
  }
});

it('highlights Trips on a trip detail and keeps Shopping available offline', () => {
  offlineStorage();
  seedOffline();
  mocks.storedSessionUserId.mockReturnValue('a');
  vi.stubGlobal('navigator', { onLine: false });
  authView(destination);
  const sidebar = authView(destination).html.match(/<nav class="section-sidebar".*?<\/nav>/)?.[0];
  expect(sidebar).toMatch(/<a aria-current="page" class="active" href="\/trips"[^>]*>Trips<\/a>/);
  expect(sidebar).toMatch(/<a class="" href="\/shopping"[^>]*>Shopping<\/a>/);
  const shopping = authView('/shopping').html;
  expect(shopping).toMatch(/<a aria-current="page" class="active" href="\/shopping"[^>]*>Shopping<\/a>/);
  expect(shopping).toContain('Shopping needs a connection.');
});

it('prefetches all unfinished trips with their lists from home, then replaces a slow cached read', async () => {
  offlineStorage();
  seedOffline();
  const fresh = { ...trip, name: 'Updated mountain trip' };
  const river = { ...trip, id: 'river', name: 'River trip' };
  const ended = { ...trip, id: 'old', start_date: '2026-12-10', end_date: '2026-12-11' };
  const listRow = { trip_id: fresh.id, created_by: 'b', created_at: stay.created_at };
  const lists = {
    todos: [{ ...listRow, id: 'task', name: 'Get a park pass', assignee_id: 'a', done: false }],
    packing: [{ ...listRow, id: 'pack', name: 'Boots', checks: [{ member_id: 'b', checked: true }] }],
    expenses: [{ ...listRow, id: 'expense', name: 'Parking', amount_usd: 12.50 }],
  };
  mocks.listTripRows.mockImplementation((table: string) => Promise.resolve({
    data: { trip_todos: lists.todos, trip_packing_items: lists.packing, trip_expenses: lists.expenses }[table], error: null,
  }));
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
  expect(mocks.listTripRows.mock.calls).toEqual([
    ['trip_todos', ['river', trip.id]], ['trip_packing_items', ['river', trip.id]], ['trip_expenses', ['river', trip.id]],
  ]);
  expect(readCachedTrips('a', 'space-a')?.data).toEqual([
    { trip: river, entries: [], lists: emptyTripLists }, { trip: fresh, entries: [stay], lists },
  ]);
  vi.stubGlobal('navigator', { onLine: false });
  const offline = tripsView(destination);
  expect(offline).toContain('Get a park pass');
  expect(offline).toContain('Boots');
  expect(offline).toContain('$92.50 of $100');
});

it.each(['PGRST205', '42703'])('keeps the Plan and cache available with missing list schema (%s)', async code => {
  offlineStorage();
  seedOffline();
  const cached = readCachedTrips('a', 'space-a');
  mocks.listTrips.mockResolvedValue({ data: [trip], error: null });
  mocks.listEntries.mockResolvedValue({ data: [stay], error: null });
  mocks.listTripRows.mockResolvedValueOnce({ data: null, error: { code, message: 'Missing schema' }, status: 400 });
  tripsView(destination);
  await flush();
  const html = tripsView(destination);
  expect(html).toContain('Cabin');
  expect(html).toContain('Apply the trip lists migrations through 0005_packing_bringers and try again.');
  expect(readCachedTrips('a', 'space-a')).toEqual(cached);
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it('prefills the active bringers and saves each packing field independently', async () => {
  const row: TripPackingItem = {
    id: 'boots', trip_id: trip.id, name: 'Boots', created_at: trip.created_at, created_by: 'a',
    checks: [{ member_id: 'a', checked: false, bringing: true }, { member_id: 'b', checked: true, bringing: false }],
  };
  const onSaved = vi.fn();
  let tree: ReactNode;
  function Editor() {
    tree = renderWithHooks(() => TripListEditor({ editor: { kind: 'packing', row }, tripId: trip.id,
      people: { me: 'a', partner: 'b', partnerName: 'Bob' }, onClose: vi.fn(), onSaved, onDeleted: vi.fn() }));
    return tree;
  }
  const view = () => renderToStaticMarkup(<Editor />);
  const setName = (value: string) => findElement<ComponentProps<'input'>>(tree, 'input').onChange!({ target: { value } } as never);
  const select = (value: string) => findElement<ComponentProps<typeof Choices>>(tree, Choices).onChange(value);
  const submit = () => findElement<ComponentProps<'form'>>(tree, 'form').onSubmit!({ preventDefault: vi.fn() } as never);

  expect(view()).toContain('<button type="button" aria-pressed="true">Me</button>');
  setName('Hiking boots');
  view();
  mocks.editPacking.mockResolvedValueOnce({ data: { ...row, name: 'Hiking boots' }, error: null });
  submit();
  await flush();

  view();
  setName(row.name);
  select('both');
  view();
  const updated = { ...row, checks: row.checks.map(box => ({ ...box, bringing: true })) };
  mocks.editPacking.mockResolvedValueOnce({ data: updated, error: null });
  submit();
  await flush();
  expect(mocks.editPacking.mock.calls).toEqual([
    ['edit_trip_packing_item', { p_item_id: row.id, p_name: 'Hiking boots' }],
    ['edit_trip_packing_item', { p_item_id: row.id, p_bringers: ['a', 'b'] }],
  ]);
  expect(onSaved).toHaveBeenLastCalledWith({ kind: 'packing', row: updated });

  view();
  select('');
  view();
  submit();
  await flush();
  expect(view()).toContain('Choose who brings this item.');
  expect(mocks.editPacking).toHaveBeenCalledTimes(2);

  vi.stubGlobal('navigator', { onLine: false });
  select('partner');
  view();
  submit();
  await flush();
  expect(mocks.editPacking).toHaveBeenCalledTimes(2);
});

it('keeps a partner tick from an in-flight refresh alongside local ticks and adds', async () => {
  offlineStorage();
  const boots: TripPackingItem = {
    id: 'boots', trip_id: trip.id, name: 'Boots', created_at: stay.created_at, created_by: 'a',
    checks: [{ member_id: 'a', checked: false }, { member_id: 'b', checked: false }],
  };
  const gloves = { ...boots, id: 'gloves', name: 'Gloves' };
  mocks.listTrips.mockResolvedValue({ data: [trip], error: null });
  mocks.listEntries.mockResolvedValue({ data: [stay], error: null });
  mocks.listTripRows.mockImplementation((table: string) =>
    Promise.resolve({ data: table === 'trip_packing_items' ? [boots] : [], error: null }));
  let access!: ReturnType<typeof useOfflineTrips>;
  function TripProbe() { access = useOfflineTrips(); return null; }
  const view = () => tripsView('/', <TripProbe />);
  view();
  await flush();
  view();

  let finish!: (result: unknown) => void;
  mocks.listTripRows.mockImplementation((table: string) => table === 'trip_packing_items'
    ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ data: [], error: null }));
  access.reload();
  view();
  await flush();
  const save = (update: (packing: TripLists['packing']) => TripLists['packing']) =>
    access.apply(trip.id, current => current?.lists
      ? { ...current, lists: { ...current.lists, packing: update(current.lists.packing) } }
      : current ?? null, false);
  save(items => setPackingCheck(items, boots.id, 'a', true));
  view();
  save(items => upsertTripRow(items, gloves));
  view();
  finish({ data: setPackingCheck([boots], boots.id, 'b', true), error: null });
  await flush();
  view();
  const packing = access.feed?.details[0].lists?.packing;
  expect(packing?.find(item => item.id === boots.id)?.checks).toEqual([
    { member_id: 'a', checked: true }, { member_id: 'b', checked: true },
  ]);
  expect(packing?.map(item => item.id)).toEqual(['boots', 'gloves']);
  expect(readCachedTrips('a', 'space-a')?.data[0].lists?.packing).toEqual(packing);
  expect(mocks.listTrips).toHaveBeenCalledTimes(2);
});

it('keeps a partner tick from an archived trip visibility refresh while saving my tick', async () => {
  offlineStorage();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', doc);
  const archived = { ...trip, start_date: '2026-12-16', end_date: '2026-12-17' };
  const boots: TripPackingItem = {
    id: 'boots', trip_id: archived.id, name: 'Boots', created_at: stay.created_at, created_by: 'a',
    checks: [{ member_id: 'a', checked: false }, { member_id: 'b', checked: false }],
  };
  mocks.listTrips.mockResolvedValue({ data: [archived], error: null });
  mocks.findTrip.mockResolvedValue({ data: archived, error: null });
  mocks.listEntries.mockResolvedValue({ data: [], error: null });
  mocks.listTripRows.mockImplementation((table: string) =>
    Promise.resolve({ data: table === 'trip_packing_items' ? [boots] : [], error: null }));
  const update = { eq: vi.fn(), select: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: { checked: true }, error: null }) };
  update.eq.mockReturnValue(update);
  update.select.mockReturnValue(update);
  mocks.updateTrip.mockReturnValue(update);

  let tree: ReactNode;
  function ArchivedTrip() {
    tree = renderWithHooks(() => TripPage({ id: archived.id, userId: 'a' }));
    return tree;
  }
  const view = () => tripsView(destination, <ArchivedTrip />);
  view();
  await flush();
  view();
  await flush();
  view();

  let finish!: (result: unknown) => void;
  mocks.listTripRows.mockImplementation((table: string) => table === 'trip_packing_items'
    ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ data: [], error: null }));
  doc.dispatchEvent(new Event('visibilitychange'));
  const packing = () => findElement<ComponentProps<typeof TripPacking>>(tree, TripPacking);
  await packing().onTick(boots.id, 'a', true);
  finish({ data: setPackingCheck([boots], boots.id, 'b', true), error: null });
  await flush();
  view();

  expect(packing().rows[0].checks).toEqual([
    { member_id: 'a', checked: true }, { member_id: 'b', checked: true },
  ]);
  expect(mocks.findTrip).toHaveBeenCalledTimes(2);
});

it('accepts five quick adds while saves are in flight, and keeps both a failed name and a newer draft', async () => {
  const pending = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
  const saved: string[] = [];
  const add = vi.fn(async (name: string) => {
    await new Promise<void>((resolve, reject) => pending.set(name, { resolve, reject }));
    saved.push(name);
  });
  let tree: ReactNode;
  function Add() {
    tree = renderWithHooks(() => TripQuickAdd({
      people: { me: 'a', partner: 'b', partnerName: 'Bob' }, disabled: false, onAdd: add,
    }));
    return tree;
  }
  const view = () => renderToStaticMarkup(<Add />);
  const input = () => findElement<ComponentProps<'input'>>(tree, 'input');
  const type = (value: string) => {
    view();
    input().onChange!({ target: { value } } as never);
    view();
  };
  const submit = () => findElement<{ onSubmit: (event: unknown) => void }>(tree, 'form')
    .onSubmit({ preventDefault: vi.fn() });
  const names = ['Boots', 'Gloves', 'Water', 'Lamp', 'Hat'];
  for (const name of names) {
    type(name);
    submit();
    view();
    expect(input().value).toBe('');
    expect(input().disabled).toBe(false);
  }
  expect(add.mock.calls).toEqual(names.map(name => [name, ['a', 'b']]));
  type('Sunscreen');
  for (const name of [...names].reverse()) pending.get(name)!.resolve();
  await flush();
  expect(saved).toEqual([...names].reverse());
  view();
  expect(input().value).toBe('Sunscreen');
  submit();
  type('Socks');
  pending.get('Sunscreen')!.reject(new Error('Save failed'));
  await flush();
  expect(view()).toContain('<b>Sunscreen</b><small>Not saved. Try again.</small>');
  expect(input().value).toBe('Socks');
  submit();
  pending.get('Socks')!.reject(new Error('Save failed'));
  await flush();
  expect(view()).toContain('<b>Socks</b><small>Not saved. Try again.</small>');
  expect(view()).toContain('<b>Sunscreen</b>');
  expect(input().value).toBe('');
});

it('ignores Enter during IME composition, including Safari’s key code 229', () => {
  const add = vi.fn().mockResolvedValue(undefined);
  let tree: ReactNode;
  function Add() {
    tree = renderWithHooks(() => TripQuickAdd({ disabled: false, onAdd: add }));
    return tree;
  }
  const view = () => renderToStaticMarkup(<Add />);
  const input = () => findElement<ComponentProps<'input'>>(tree, 'input');
  const submit = () => findElement<{ onSubmit: (event: unknown) => void }>(tree, 'form')
    .onSubmit({ preventDefault: vi.fn() });
  const enter = { key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false }, preventDefault: vi.fn() };
  view();
  input().onCompositionStart!({} as never);
  input().onChange!({ target: { value: 'Raincoat' } } as never);
  view();
  input().onKeyDown!(enter as never);
  submit();
  expect(add).not.toHaveBeenCalled();
  input().onCompositionEnd!({} as never);
  input().onKeyDown!({ ...enter, keyCode: 229 } as never);
  submit();
  expect(add).not.toHaveBeenCalled();
  expect(enter.preventDefault).not.toHaveBeenCalled();
  input().onKeyDown!(enter as never);
  submit();
  expect(add).toHaveBeenCalledExactlyOnceWith('Raincoat', []);
});

it.each([
  Object.assign(new Error('Failed to fetch'), { status: 0 }),
  Object.assign(new Error('permission denied'), { status: 401, code: '42501' }),
])('reverts a failed tick and keeps the user and cache when writes lose the connection ($status)', async error => {
  offlineStorage();
  seedOffline();
  const cached = readCachedTrips('a', 'space-a');
  const notify = vi.fn();
  let fail!: (error: Error) => void;
  const save = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
  let tree: ReactNode;
  function Check() {
    const { offline } = useOfflineTrips();
    tree = renderWithHooks(() => TripCheck({ label: 'Boots · Bob', value: false, disabled: offline, save, onFailure: notify }));
    return tree;
  }
  const view = () => tripsView('/', <Check />);
  const input = () => findElement<ComponentProps<'input'>>(tree, 'input');
  mocks.listTrips.mockImplementation(() => new Promise(() => {}));
  view();
  input().onChange!({ target: { checked: true } } as never);
  view();
  expect(input().checked).toBe(true);
  fail(error);
  await flush();
  view();
  expect(input().checked).toBe(false);
  expect(input().disabled).toBe(true);
  expect(notify).toHaveBeenLastCalledWith('Boots · Bob: check not saved. No connection.');
  expect(mocks.signOut).not.toHaveBeenCalled();
  expect(readCachedTrips('a', 'space-a')).toEqual(cached);
});

it('reverts a packing toggle and reports the failure if the other phone removed the box', async () => {
  const query = { eq: vi.fn(), select: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
  query.eq.mockReturnValue(query);
  query.select.mockReturnValue(query);
  mocks.updateTrip.mockReturnValue(query);
  const notify = vi.fn();
  let tree: ReactNode;
  function Check() {
    tree = renderWithHooks(() => TripCheck({ label: 'Boots · Bob', value: false, disabled: false,
      save: checked => tickTripPackingItem('boots', 'b', checked), onFailure: notify }));
    return tree;
  }
  const view = () => renderToStaticMarkup(<Check />);
  const input = () => findElement<ComponentProps<'input'>>(tree, 'input');
  view();
  input().onChange!({ target: { checked: true } } as never);
  view();
  expect(input().checked).toBe(true);
  await flush();
  view();
  expect(query.eq).toHaveBeenCalledWith('bringing', true);
  expect(input().checked).toBe(false);
  expect(notify).toHaveBeenLastCalledWith('Boots · Bob: check not saved. This box is no longer available. Refresh the packing list.');
});

it('requires both a verified data readback and an activated controlling worker for Offline ready', async () => {
  const storage = offlineStorage();
  saveCachedAccount('a', { member: true, spaceId: 'space-a', spaceName: 'Space A', profile: alex, partner: bob });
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
  expect(readCachedTrips('a', 'space-a')).toBeNull();
  for (const effect of tripScope.effects) effect?.cleanup?.();
  tripScope = { slots: [], effects: [] };
  worker.controller = null;
  tripsView(destination);
  await flush();
  expect(readCachedTrips('a', 'space-a')?.data[0].trip).toEqual(trip);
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
    rendered.editor = renderWithHooks(() => TripForm({ userId: 'a', spaceId: 'space-a', trip, onClose: vi.fn(), onSaved }));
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
    form.tree = renderWithHooks(() => TripForm({ trip, userId: 'a', spaceId: 'space-a', onClose: vi.fn(), onSaved }));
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
  expect(offline).toMatch(/<button[^>]*disabled=""[^>]*>Save trip<\/button>/);
  expect(onSaved).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(15_000);
  view();
  await flush();
  view();
  submit();
  await flush();
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved);
});

function findElement<Props>(tree: ReactNode, tag: string | JSXElementConstructor<never>): Props {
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
  expect(readCachedTrips('a', 'space-a')?.data[0].trip).toEqual(trip);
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
      expect(html).not.toContain('Shopping needs a connection.');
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
    return <TripListPage userId="a" spaceId="space-a" />;
  }
  const view = () => tripsView('/trips', <List />);
  view();
  await flush();
  expect(view()).toContain(ended.name);
  expect(readCachedTrips('a', 'space-a')?.data.map(row => row.trip.id)).toEqual([trip.id]);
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
