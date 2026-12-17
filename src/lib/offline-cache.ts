import { savedTripLink, validateTrip } from './trips';
import type { TripData } from './trips-api';
import type { TripLists } from './trip-lists';
import type { Profile, Trip, TripEntry } from './types';

const prefix = 'couple-lab:offline:';
const version = 2;
let cacheEpoch = 0;

export type CachedAccount = { member: true; spaceId: string; spaceName: string; profile: Profile | null; partner: Profile | null };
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

function isAccount(value: unknown, userId: string, spaceId: string): value is CachedAccount {
  return record(value) && value.member === true && value.spaceId === spaceId && string(value.spaceName)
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

function isEntry(value: unknown, tripId: string, spaceId: string): value is TripEntry {
  if (!record(value) || !string(value.id) || value.trip_id !== tripId || value.space_id !== spaceId || !string(value.title)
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

function isTripData(value: unknown, spaceId: string): value is TripData {
  if (!record(value) || !record(value.trip) || value.trip.space_id !== spaceId || !isTrip(value.trip) || !Array.isArray(value.entries)) return false;
  const { id } = value.trip;
  return value.entries.every(entry => isEntry(entry, id, spaceId))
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

function isTrips(value: unknown, _userId: string, spaceId: string): value is TripData[] {
  return Array.isArray(value) && value.every(row => isTripData(row, spaceId))
    && new Set(value.map(row => row.trip.id)).size === value.length;
}

type CacheKind = 'account' | 'trips';
type Validator<T> = (value: unknown, userId: string, spaceId: string) => value is T;

function userKey(kind: CacheKind, userId: string) {
  return `${prefix}${kind}:${userId}`;
}

function key(kind: CacheKind, userId: string, spaceId: string) {
  return `${userKey(kind, userId)}:${spaceId}`;
}

function storedKeys() {
  return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
}

function discardLegacyKeys() {
  try {
    for (const entry of storedKeys()) {
      if (entry && /^couple-lab:offline:(account|trips):[^:]+$/.test(entry)) localStorage.removeItem(entry);
    }
  } catch {
    // An unavailable store is a cache miss.
  }
}

function read<T>(kind: CacheKind, userId: string, spaceId: string, validate: Validator<T>) {
  try {
    const raw = localStorage.getItem(key(kind, userId, spaceId));
    const cached: unknown = raw === null ? null : JSON.parse(raw);
    if (record(cached) && cached.version === version && cached.userId === userId && cached.spaceId === spaceId
      && typeof cached.savedAt === 'number' && cached.savedAt > 0 && Number.isFinite(new Date(cached.savedAt).getTime())
      && validate(cached.data, userId, spaceId)) return { savedAt: cached.savedAt, data: cached.data };
  } catch {
    // Storage can be unavailable or contain invalid JSON.
  }
  return null;
}

function write<T>(kind: CacheKind, userId: string, spaceId: string, data: T, validate: Validator<T>) {
  if (!spaceId || !validate(data, userId, spaceId)) return null;
  const savedAt = Date.now();
  try {
    const raw = JSON.stringify({ version, userId, spaceId, savedAt, data });
    localStorage.setItem(key(kind, userId, spaceId), raw);
    if (localStorage.getItem(key(kind, userId, spaceId)) === raw) return read(kind, userId, spaceId, validate);
  } catch {
    // A quota or storage failure must not interrupt the online view.
  }
  return null;
}

export function readCachedAccount(userId: string, spaceId?: string) {
  discardLegacyKeys();
  if (spaceId) return read('account', userId, spaceId, isAccount)?.data ?? null;
  try {
    // A cold offline launch knows the session user but has no verified space.
    const start = `${userKey('account', userId)}:`;
    const matches = storedKeys().filter(entry => entry?.startsWith(start));
    if (matches.length === 1) return read('account', userId, matches[0]!.slice(start.length), isAccount)?.data ?? null;
  } catch {
    // Storage may have been blocked by the browser.
  }
  return null;
}

export function saveCachedAccount(userId: string, account: CachedAccount) {
  discardLegacyKeys();
  return write('account', userId, account.spaceId, account, isAccount);
}

export function readCachedTrips(userId: string, spaceId: string) {
  discardLegacyKeys();
  return read('trips', userId, spaceId, isTrips);
}

export const saveCachedTrips = (userId: string, spaceId: string, trips: TripData[]) =>
  write('trips', userId, spaceId, trips, isTrips);
export const offlineCacheEpoch = () => cacheEpoch;

export function clearOfflineCache(userId?: string) {
  cacheEpoch++;
  try {
    for (const entry of storedKeys()) {
      if (entry?.startsWith(prefix) && (!userId || (['account', 'trips'] as const).some(kind => {
        const start = userKey(kind, userId);
        return entry === start || entry.startsWith(`${start}:`);
      }))) localStorage.removeItem(entry);
    }
  } catch {
    // Storage may have been blocked by the browser.
  }
}
