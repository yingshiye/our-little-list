import { describe, expect, it } from 'vitest';
import type { Trip, TripEntry } from './types';
import { appleDirections, dayRoute, expandedDays, formatTripTime, itineraryDays, savedTripLink, selectStays, tripCountdown, tripLength, tripLink, validateTrip } from './trips';

const trip: Trip = {
  id: 'trip', name: 'Coast', start_date: '2026-12-01', end_date: '2026-12-07',
  budget_usd: null, created_by: 'a', created_at: '2026-11-30T12:00:00Z',
};

function entry(id: string, input: Partial<TripEntry> = {}): TripEntry {
  return {
    id, trip_id: trip.id, title: id, day_number: 1, time: null, address: null, notes: null,
    link: null, cost_usd: null, is_stay: false, end_day_number: null, created_by: 'a',
    created_at: '2026-11-30T12:00:00Z', updated_at: '2026-11-30T12:00:00Z', ...input,
  };
}

describe('Apple Maps', () => {
  it('omits the route without an address and uses the single address as destination', () => {
    expect(appleDirections([null, '  '])).toBeUndefined();
    expect(appleDirections([' 37.7749,-122.4194 ']))
      .toBe('https://maps.apple.com/directions?destination=37.7749%2C-122.4194&mode=driving');
  });
  it('encodes Chinese text, special characters, and coordinates and preserves waypoint order', () => {
    const stops = ['\u897f\u6e56 #1? & Café', '37.7749,-122.4194', 'Pier 2 + Market / Gate'];
    const link = appleDirections(stops)!;
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('https://maps.apple.com/directions');
    expect(url.searchParams.getAll('waypoint')).toEqual(stops.slice(0, -1));
    expect(url.searchParams.get('destination')).toBe(stops[2]);
    expect(url.searchParams.get('mode')).toBe('driving');
    expect(url.searchParams.has('source')).toBe(false);
    expect(link).toContain('%E8%A5%BF%E6%B9%96%20%231%3F%20%26%20Caf%C3%A9');
    expect(link).toContain('Pier%202%20%2B%20Market%20%2F%20Gate');
  });
  it('uses the timed order, then creation time, and excludes stays and unscheduled entries', () => {
    const [day, ...rest] = itineraryDays(trip, [
      entry('Untimed later', { address: 'Last', created_at: '2026-11-30T12:00:01Z' }),
      entry('Alternate', { day_number: null, address: 'Alternate' }),
      entry('Stay', { is_stay: true, address: 'Stay' }),
      entry('Second', { time: '11:00:00', address: 'Second' }),
      entry('First', { time: '09:30:00', address: 'First' }),
      entry('Untimed earlier', { address: 'Third' }),
      entry('No address', { time: '08:00:00' }),
    ]);
    expect(day.entries.map(row => row.title)).toEqual(['No address', 'First', 'Second', 'Untimed earlier', 'Untimed later']);
    const url = new URL(dayRoute(day)!);
    expect(url.searchParams.getAll('waypoint')).toEqual(['First', 'Second', 'Third']);
    expect(url.searchParams.get('destination')).toBe('Last');
    expect(dayRoute(rest.at(-1)!)).toBeUndefined();
    expect(dayRoute(rest[0])).toBeUndefined();
  });
});

describe('Day numbers and stays', () => {
  it('keeps entries attached to day numbers after a date change or shortening', () => {
    const row = entry('Late', { day_number: 7, address: 'Pier' });
    const shifted = { ...trip, start_date: '2026-12-04', end_date: '2026-12-10' };
    expect(itineraryDays(shifted, [row])[6]).toEqual({ day: 7, date: '2026-12-10', entries: [row] });
    const shortened = itineraryDays({ ...shifted, end_date: '2026-12-08' }, [row]);
    expect(shortened.at(-1)).toEqual({ day: null, date: null, entries: [row] });
    expect(dayRoute(shortened.at(-1)!)).toBeUndefined();
    expect(row.day_number).toBe(7);
    expect(itineraryDays(shifted, [row])[6].entries).toEqual([row]);
  });
  it('shows the earliest booked stay before traveling and the stay covering tonight during the trip', () => {
    const a = entry('First stay', { is_stay: true, day_number: 1, end_day_number: 3 });
    const b = entry('Second stay', { is_stay: true, day_number: 3, end_day_number: 5 });
    const c = entry('Undated stay', { is_stay: true, day_number: null });
    const stays = [b, c, a];
    expect(selectStays(trip, stays, '2026-11-30')).toEqual({ primary: a, others: [b, c] });
    expect(selectStays(trip, stays, '2026-12-02').primary).toBe(a);
    expect(selectStays(trip, stays, '2026-12-03')).toEqual({ primary: b, others: [a, c] });
    expect(selectStays(trip, [entry('Place')], '2026-12-03')).toEqual({ primary: undefined, others: [] });
  });
  it('validates inclusive calendar dates across leap days, years, and the 60-day limit', () => {
    expect(tripLength({ start_date: '2028-02-28', end_date: '2028-03-01' })).toBe(3);
    expect(tripLength({ start_date: '2026-12-01', end_date: '2027-01-29' })).toBe(60);
    expect(() => validateTrip({ ...trip, end_date: '2027-01-30' })).toThrow('at most 60');
    expect(() => validateTrip({ ...trip, end_date: '2026-11-30' })).toThrow('on or after');
    expect(() => validateTrip({ ...trip, start_date: '2027-02-29' })).toThrow('start date');
    expect(tripCountdown(trip, '2026-11-30')).toBe('In 1 day');
    expect(tripCountdown(trip, '2026-12-03')).toBe('Day 3 of 7');
  });
  it('opens all days if they fit and fits only whole days otherwise, starting at today', () => {
    const heights = Array.from({ length: 5 }, () => ({ collapsed: 44, expanded: 100 }));
    expect(expandedDays(heights, 500, 3)).toEqual([0, 1, 2, 3, 4]);
    expect(expandedDays(heights, 299, 0)).toEqual([0, 1]);
    expect(expandedDays(heights, 0, 0)).toEqual([0]);
    expect(expandedDays(heights, 388, 3)).toEqual([0, 3, 4]);
    expect(expandedDays(heights, 387, 3)).toEqual([0, 3]);
  });
});

describe('Trip entry links', () => {
  it.each(['javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/plain,hello', '//example.com', 'ftp://example.com', 'https://'])('rejects %j at save and render', link => {
    expect(() => savedTripLink(link)).toThrow('http:// or https://');
    expect(tripLink(link)).toBeUndefined();
  });
  it('normalizes explicit HTTP(S) links and allows clearing the link', () => {
    expect(savedTripLink(' HtTp://example.com/my path ')).toBe('http://example.com/my%20path');
    expect(savedTripLink('https://example.com/')).toBe('https://example.com/');
    expect(savedTripLink('   ', 'https://example.com/')).toBeNull();
  });
});

describe('formatTripTime', () => {
  it.each([['00:00', '12:00 AM'], ['00:05:00', '12:05 AM'], ['09:30', '9:30 AM'], ['12:00:00', '12:00 PM'], ['15:00:00', '3:00 PM'], ['23:59', '11:59 PM']])('shows %s as %s', (stored, shown) => {
    expect(formatTripTime(stored)).toBe(shown);
  });
});
