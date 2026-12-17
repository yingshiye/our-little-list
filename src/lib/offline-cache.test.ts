import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearOfflineCache, readCachedAccount, readCachedTrips, saveCachedAccount, saveCachedTrips } from './offline-cache';

const prefix = 'couple-lab:offline:';
const user = 'alice';
const spaceA = 'space-a';
const spaceB = 'space-b';
const account = { member: true as const, spaceId: spaceA, spaceName: 'Space A', profile: null, partner: null };
const trip = {
  id: 'trip-a', space_id: spaceA, name: 'Lake trip', start_date: '2026-12-16', end_date: '2026-12-18',
  budget_usd: 100, created_by: user, created_at: '2026-12-16T08:00:00Z',
};

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() { return entries.size; },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('discards legacy account and trip entries and leaves unrelated preferences intact', () => {
  const oldAccountKey = `${prefix}account:${user}`;
  const oldTripsKey = `${prefix}trips:${user}`;
  localStorage.setItem(oldAccountKey, JSON.stringify({
    version: 1, userId: user, savedAt: Date.now(), data: { member: true, profile: null, partner: null },
  }));
  localStorage.setItem(oldTripsKey, JSON.stringify({ version: 1, userId: user, savedAt: Date.now(), data: [] }));
  localStorage.setItem('shopping-preference', 'all');

  expect(readCachedAccount(user)).toBeNull();
  expect(readCachedTrips(user, spaceA)).toBeNull();
  expect(localStorage.getItem(oldAccountKey)).toBeNull();
  expect(localStorage.getItem(oldTripsKey)).toBeNull();
  expect(localStorage.getItem('shopping-preference')).toBe('all');
  expect(saveCachedAccount(user, account)?.data).toEqual(account);
});

it('keeps account and trip reads scoped to the user and space', () => {
  saveCachedAccount(user, account);
  const details = [{ trip, entries: [] }];
  expect(saveCachedTrips(user, spaceA, details)?.data).toEqual(details);

  expect(readCachedAccount(user, spaceA)).toEqual(account);
  expect(readCachedAccount(user, spaceB)).toBeNull();
  expect(readCachedAccount('ben')).toBeNull();
  expect(readCachedTrips(user, spaceB)).toBeNull();
  expect(readCachedTrips('ben', spaceA)).toBeNull();
  expect(saveCachedTrips(user, spaceB, details)).toBeNull();

  saveCachedAccount(user, { ...account, spaceId: spaceB, spaceName: 'Space B' });
  expect(readCachedAccount(user)).toBeNull();
  clearOfflineCache(user);
  expect(localStorage.length).toBe(0);
});

it('rejects a cached payload copied into a different space key', () => {
  saveCachedAccount(user, account);
  saveCachedTrips(user, spaceA, [{ trip, entries: [] }]);
  for (const kind of ['account', 'trips']) {
    const key = `${prefix}${kind}:${user}:`;
    localStorage.setItem(key + spaceB, localStorage.getItem(key + spaceA)!);
  }
  expect(readCachedAccount(user, spaceB)).toBeNull();
  expect(readCachedTrips(user, spaceB)).toBeNull();
});
