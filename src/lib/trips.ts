import type { Trip, TripEntry } from './types';

export type TripInput = Pick<Trip, 'name' | 'start_date' | 'end_date' | 'budget_usd'>;
export type EntryInput = Pick<TripEntry, 'title' | 'day_number' | 'time' | 'address' | 'notes' | 'link' | 'cost_usd' | 'is_stay' | 'end_day_number'>;
export type TripDay = { day: number | null; date: string | null; entries: TripEntry[] };

const dayMs = 86_400_000;
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayDate = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const numericDate = new Intl.DateTimeFormat('en-US', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });

function dateValue(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return NaN;
  const value = Date.parse(date);
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === date ? value : NaN;
}

export function localDate(now = new Date()) {
  return [String(now.getFullYear()).padStart(4, '0'), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

function daysBetween(start: string, end: string) {
  return (dateValue(end) - dateValue(start)) / dayMs;
}

export function tripLength({ start_date, end_date }: Pick<Trip, 'start_date' | 'end_date'>) {
  return 1 + daysBetween(start_date, end_date);
}

export function tripDayNumber(trip: Trip, today: string) {
  return 1 + daysBetween(trip.start_date, today);
}

export function formatTripDates(trip: Trip) {
  const start = dateValue(trip.start_date);
  const end = dateValue(trip.end_date);
  if (start === end) return fullDate.format(start);
  const sameYear = trip.start_date.slice(0, 4) === trip.end_date.slice(0, 4);
  return `${(sameYear ? shortDate : fullDate).format(start)} – ${fullDate.format(end)}`;
}

export function tripStartStub(date: string) {
  const [month, day] = shortDate.format(dateValue(date)).split(' ');
  return { month, day };
}

export function formatTripDay(date: string) {
  return dayDate.format(dateValue(date));
}

function dateOnTripDay(startDate: string, day: number) {
  return dateValue(startDate) + (day - 1) * dayMs;
}

export function formatTripDayShort(startDate: string, day: number) {
  return numericDate.format(dateOnTripDay(startDate, day));
}

// Stored as 24-hour "HH:MM[:SS]"; always shown on a 12-hour clock.
export function formatTripTime(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function tripCountdown(trip: Trip, today: string) {
  const untilStart = daysBetween(today, trip.start_date);
  if (untilStart > 0) return `In ${untilStart} ${untilStart === 1 ? 'day' : 'days'}`;
  if (untilStart === 0) return 'Starts today';
  if (today > trip.end_date) return 'Past trip';
  return `Day ${tripDayNumber(trip, today)} of ${tripLength(trip)}`;
}

export function validateTrip(input: TripInput) {
  if (!input.name.trim()) throw new Error('Enter where you’re going.');
  const days = tripLength(input);
  if (!Number.isFinite(days) || days < 1) throw new Error('Enter a start date and an end date on or after it.');
  if (days > 60) throw new Error('A trip can be at most 60 days long.');
}

export function optionalAmount(value: string, label: string) {
  if (!value.trim()) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`Enter a nonnegative ${label.toLowerCase()} in USD.`);
  return amount;
}

export function tripLink(value: string | null) {
  const text = value?.trim();
  if (!text || !/^https?:\/\/[^/?#\s]/i.test(text)) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function savedTripLink(value: string, previous: string | null = null) {
  // Preserve the original value so an untouched link stays out of the update payload.
  if (value === (previous ?? '')) return previous;
  if (!value.trim()) return null;
  const url = tripLink(value);
  if (!url) throw new Error('Enter a link beginning with http:// or https://.');
  return url;
}

export function changedFields<T extends object>(original: T, updated: T): Partial<T> {
  const changes: Partial<T> = {};
  for (const key of Object.keys(updated) as Array<keyof T>) {
    if (updated[key] !== original[key]) changes[key] = updated[key];
  }
  return changes;
}

function sortEntries(a: TripEntry, b: TripEntry) {
  return (a.time ?? '\uffff').localeCompare(b.time ?? '\uffff')
    || Date.parse(a.created_at) - Date.parse(b.created_at)
    || a.id.localeCompare(b.id);
}

export function itineraryDays(trip: Trip, entries: TripEntry[]): TripDay[] {
  const length = tripLength(trip);
  const days: TripDay[] = Array.from({ length }, (_, index) => ({
    day: index + 1,
    date: new Date(dateOnTripDay(trip.start_date, index + 1)).toISOString().slice(0, 10),
    entries: [],
  }));
  const unscheduled: TripDay = { day: null, date: null, entries: [] };
  for (const entry of entries) {
    if (entry.is_stay) continue;
    const group = entry.day_number == null ? unscheduled : days[entry.day_number - 1] ?? unscheduled;
    group.entries.push(entry);
  }
  return [...days, unscheduled].map(group => ({ ...group, entries: group.entries.sort(sortEntries) }));
}

export function appleDirections(addresses: readonly (string | null)[]) {
  const stops = addresses.flatMap(address => address?.trim() ? [address.trim()] : []);
  const destination = stops.pop();
  if (!destination) return undefined;
  const query = new URLSearchParams({ destination, mode: 'driving' });
  for (const stop of stops) query.append('waypoint', stop);
  // Use percent escapes for spaces so native URL parsers don't read them as literal plus signs.
  return `https://maps.apple.com/directions?${query.toString().replaceAll('+', '%20')}`;
}

export function dayRoute(day: TripDay) {
  return day.day === null ? undefined : appleDirections(day.entries.map(entry => entry.address));
}

export function selectStays(trip: Trip, entries: TripEntry[], today: string) {
  const length = tripLength(trip);
  const stays = entries.filter(entry => entry.is_stay).sort((a, b) => {
    const day = (entry: TripEntry) => entry.day_number != null && entry.day_number <= length ? entry.day_number : Infinity;
    return day(a) - day(b) || Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id);
  });
  const todayNumber = tripDayNumber(trip, today);
  // The checkout day belongs to the next stay. A stay without checkout covers its check-in night.
  const tonight = stays.find(({ day_number: checkIn, end_day_number: checkOut }) =>
    checkIn != null && todayNumber >= checkIn && todayNumber < Math.max(checkIn + 1, checkOut ?? 0));
  const next = stays.find(stay => stay.day_number != null && stay.day_number > todayNumber && stay.day_number <= length);
  const primary = todayNumber >= 1 && todayNumber <= length ? tonight ?? next ?? stays[0] : stays[0];
  return { primary, others: stays.filter(stay => stay !== primary) };
}

export function expandedDays(heights: readonly { collapsed: number; expanded: number }[], available: number, first: number) {
  if (heights.reduce((total, day) => total + day.expanded, 0) <= available) {
    return heights.map((_, index) => index);
  }
  // On an active trip, start looking for room at today, while keeping Day 1 open.
  const open = new Set([0, first]);
  let used = 0;
  for (let index = 0; index < heights.length; index++) {
    const { collapsed, expanded } = heights[index];
    if (open.has(index)) used += expanded;
    else if (index < first) used += collapsed;
    else if (used + expanded <= available) {
      open.add(index);
      used += expanded;
    } else break;
  }
  return [...open];
}
