import { savedTripLink, validateTrip } from './trips';
import type { TripData } from './trips-api';
import type { TripLists } from './trip-lists';
import type { Profile, Trip, TripEntry } from './types';

const prefix = 'couple-lab:offline:';
const version = 1;
let cacheEpoch = 0;

export type CachedAccount = { member: true; profile: Profile | null; partner: Profile | null };
export type OfflineTrips = { savedAt: number; data: TripData[] };

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => typeof value === 'object' && value !== null && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string';
const timestamp = (value: unknown) => string(value) && Number.isFinite(Date.parse(value));
const textOrNull = (value: unknown) => value === null || string(value);
const amount = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
const day = (value: unknown) => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1);

function isProfile(value: unknown): value is Profile {
  return record(value) && string(value.user_id) && string(value.display_name) && timestamp(value.created_at)
    && string(value.animal) && ['bunny', 'cat', 'dog', 'bear'].includes(value.animal) && string(value.color) && /^#[0-9a-f]{6}$/i.test(value.color);
}

function isAccount(value: unknown, userId: string): value is CachedAccount {
  return record(value) && value.member === true
    && (value.profile === null || (isProfile(value.profile) && value.profile.user_id === userId))
    && (value.partner === null || (isProfile(value.partner) && value.partner.user_id !== userId));
}

function isTrip(value: unknown): value is Trip {
  if (!record(value) || !string(value.id) || !string(value.name) || !string(value.start_date) || !string(value.end_date)
    || !string(value.created_by) || !timestamp(value.created_at) || !amount(value.budget_usd)) return false;
  try {
    validateTrip(value as Trip);
    return true;
  } catch {
    return false;
  }
}

function isEntry(value: unknown, tripId: string): value is TripEntry {
  if (!record(value) || !string(value.id) || value.trip_id !== tripId || !string(value.title)
    || !day(value.day_number) || !day(value.end_day_number) || !textOrNull(value.time) || !textOrNull(value.address)
    || !textOrNull(value.notes) || !amount(value.cost_usd) || typeof value.is_stay !== 'boolean'
    || !string(value.created_by) || !timestamp(value.created_at) || !timestamp(value.updated_at)) return false;
  if (typeof value.time === 'string' && !/^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?|24:00:00)$/.test(value.time)) return false;
  if (value.link === null) return true;
  if (!string(value.link)) return false;
  try {
    return savedTripLink(value.link) !== null;
  } catch {
    return false;
  }
}

function isTripData(value: unknown): value is TripData {
  if (!record(value) || !isTrip(value.trip) || !Array.isArray(value.entries)) return false;
  const { id } = value.trip;
  return value.entries.every(entry => isEntry(entry, id))
    && new Set(value.entries.map(entry => entry.id)).size === value.entries.length
    && (value.lists === undefined || isTripLists(value.lists, id));
}

function isTripLists(value: unknown, tripId: string): value is TripLists {
  if (!record(value)) return false;
  function validRows(rows: unknown, fieldsMatch: (row: RecordValue) => boolean) {
    return Array.isArray(rows) && rows.every(row => record(row) && row.trip_id === tripId && string(row.id)
      && string(row.name) && string(row.created_by) && timestamp(row.created_at) && fieldsMatch(row))
      && new Set(rows.map(row => row.id)).size === rows.length;
  }
  return validRows(value.todos, row => typeof row.done === 'boolean' && textOrNull(row.assignee_id))
    && validRows(value.expenses, row => row.amount_usd !== null && amount(row.amount_usd))
    && validRows(value.packing, row => Array.isArray(row.checks) && row.checks.length >= 1 && row.checks.length <= 2
      && row.checks.every(box => record(box) && string(box.member_id) && typeof box.checked === 'boolean'
        && (box.bringing === undefined || typeof box.bringing === 'boolean'))
      && new Set(row.checks.map(box => box.member_id)).size === row.checks.length);
}

function isTrips(value: unknown): value is TripData[] {
  return Array.isArray(value) && value.every(isTripData)
    && new Set(value.map(row => row.trip.id)).size === value.length;
}

function key(kind: 'account' | 'trips', userId: string) {
  return `${prefix}${kind}:${userId}`;
}

function read<T>(kind: 'account' | 'trips', userId: string, validate: (value: unknown, userId: string) => value is T) {
  try {
    const raw = localStorage.getItem(key(kind, userId));
    const cached: unknown = raw === null ? null : JSON.parse(raw);
    if (record(cached) && cached.version === version && cached.userId === userId
      && typeof cached.savedAt === 'number' && cached.savedAt > 0 && Number.isFinite(new Date(cached.savedAt).getTime())
      && validate(cached.data, userId)) return { savedAt: cached.savedAt, data: cached.data };
  } catch {
    // Storage can be unavailable or contain invalid JSON.
  }
  return null;
}

function write<T>(kind: 'account' | 'trips', userId: string, data: T, validate: (value: unknown, userId: string) => value is T) {
  if (!validate(data, userId)) return null;
  const savedAt = Date.now();
  try {
    const raw = JSON.stringify({ version, userId, savedAt, data });
    localStorage.setItem(key(kind, userId), raw);
    if (localStorage.getItem(key(kind, userId)) === raw) return read(kind, userId, validate);
  } catch {
    // A quota or storage failure must not interrupt the online view.
  }
  return null;
}

export const readCachedAccount = (userId: string) => read('account', userId, isAccount)?.data ?? null;
export const saveCachedAccount = (userId: string, account: CachedAccount) => write('account', userId, account, isAccount);
export const readCachedTrips = (userId: string) => read('trips', userId, isTrips);
export const saveCachedTrips = (userId: string, trips: TripData[]) => write('trips', userId, trips, isTrips);
export const offlineCacheEpoch = () => cacheEpoch;

export function clearOfflineCache(userId?: string) {
  cacheEpoch++;
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const entry = localStorage.key(index);
      if (entry?.startsWith(prefix) && (!userId || entry === key('account', userId) || entry === key('trips', userId))) {
        localStorage.removeItem(entry);
      }
    }
  } catch {
    // Storage may have been blocked by the browser.
  }
}
