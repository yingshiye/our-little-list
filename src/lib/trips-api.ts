import { client, postgrestError } from './account';
import { requireOnline } from './offline-network';
import { countTripListRows, loadTripLists } from './trip-lists-api';
import type { TripLists } from './trip-lists';
import { changedFields, type EntryInput, type TripInput } from './trips';
import type { Trip, TripEntry } from './types';

export type TripData = { trip: Trip; entries: TripEntry[]; lists?: TripLists };

async function listRows<T extends { id: string }>(table: 'trips' | 'trip_entries', tripId?: string) {
  // Keyset pagination also keeps the itinerary complete past the API's per-request row limit.
  const rows: T[] = [];
  const pageSize = 250;
  let after: string | undefined;
  while (true) {
    let request = client().from(table).select('*').order('id').limit(pageSize);
    if (tripId) request = request.eq('trip_id', tripId);
    if (after) request = request.gt('id', after);
    const { data, error, status } = await request;
    if (error) throw await postgrestError(error, status);
    const page = data as T[];
    rows.push(...page);
    if (!page.length) return rows;
    after = page[page.length - 1].id;
    if (page.length < pageSize) return rows;
  }
}

export async function loadTrips() {
  const trips = await listRows<Trip>('trips');
  return trips.sort((a, b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name));
}

export async function loadTrip(id: string): Promise<TripData | null> {
  const [trip, entries, lists] = await Promise.all([
    client().from('trips').select('*').eq('id', id).maybeSingle(),
    loadTripEntries(id),
    loadTripLists([id]),
  ]);
  if (trip.error) throw await postgrestError(trip.error, trip.status);
  return trip.data ? { trip: trip.data as Trip, entries, lists: lists?.get(id) } : null;
}

export function loadTripEntries(id: string) {
  return listRows<TripEntry>('trip_entries', id);
}

async function countTripEntries(id: string) {
  const { count, error, status } = await client().from('trip_entries').select('id', { count: 'exact', head: true }).eq('trip_id', id);
  if (error) throw await postgrestError(error, status);
  if (count === null) throw new Error('Could not count the trip’s entries. Try again.');
  return count;
}

export async function countTripItems(id: string) {
  const [entries, lists] = await Promise.all([countTripEntries(id), countTripListRows(id)]);
  return entries + lists;
}

export async function createTrip(userId: string, spaceId: string, input: TripInput): Promise<Trip> {
  requireOnline();
  const { data, error, status } = await client().from('trips').insert({ ...input, created_by: userId, space_id: spaceId }).select().single();
  if (error) throw await postgrestError(error, status);
  return data as Trip;
}

export async function editTrip(id: string, original: TripInput, input: TripInput): Promise<Trip> {
  requireOnline();
  const changes = changedFields(original, input);
  const table = client().from('trips');
  const request = Object.keys(changes).length ? table.update(changes).select() : table.select();
  const { data, error, status } = await request.eq('id', id).maybeSingle();
  if (error) throw await postgrestError(error, status);
  if (!data) throw new Error('This trip has been deleted.');
  return data as Trip;
}

export async function deleteTrip(id: string) {
  requireOnline();
  const { data, error, status } = await client().from('trips').delete().eq('id', id).select('id').maybeSingle();
  if (error) throw await postgrestError(error, status);
  if (!data) throw new Error('This trip has already been deleted.');
}

export async function createTripEntry(tripId: string, userId: string, input: EntryInput): Promise<TripEntry> {
  requireOnline();
  const { data, error, status } = await client().from('trip_entries')
    .insert({ ...input, trip_id: tripId, created_by: userId }).select().single();
  if (error?.code === '23503') throw new Error('This trip is no longer available. Your entry was not saved.');
  if (error) throw await postgrestError(error, status);
  return data as TripEntry;
}

export async function editTripEntry(tripId: string, id: string, original: EntryInput, input: EntryInput): Promise<TripEntry> {
  requireOnline();
  const changes = changedFields(original, input);
  const table = client().from('trip_entries');
  const request = Object.keys(changes).length ? table.update(changes).select() : table.select();
  const { data, error, status } = await request.eq('id', id).eq('trip_id', tripId).maybeSingle();
  if (error) throw await postgrestError(error, status);
  if (!data) throw new Error('This entry has been deleted.');
  return data as TripEntry;
}

export async function deleteTripEntry(tripId: string, id: string) {
  requireOnline();
  const { data, error, status } = await client().from('trip_entries').delete()
    .eq('id', id).eq('trip_id', tripId).select('id').maybeSingle();
  if (error) throw await postgrestError(error, status);
  if (!data) throw new Error('This entry has already been deleted.');
}
