import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTrip, createTripEntry, deleteTrip, deleteTripEntry, editTrip, editTripEntry } from './trips-api';
import type { EntryInput, TripInput } from './trips';

const { table, query } = vi.hoisted(() => ({
  table: vi.fn(),
  query: { insert: vi.fn(), single: vi.fn(), update: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() },
}));
vi.mock('./account', () => ({ client: () => ({ from: table }) }));

const original: EntryInput = {
  title: 'Museum', day_number: 7, time: '13:00:00', end_day_number: null, address: '123 Main',
  notes: 'Open daily', link: null, cost_usd: null, is_stay: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  table.mockReturnValue(query);
  query.update.mockReturnValue(query);
  query.insert.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
});

it('creates a trip in the explicit space', async () => {
  const input: TripInput = { name: 'Portland', start_date: '2026-12-01', end_date: '2026-12-08', budget_usd: null };
  const payload = { ...input, space_id: 'space-a', created_by: 'member' };
  const saved = { ...payload, id: 'trip' };
  query.single.mockResolvedValue({ data: saved, error: null });

  await expect(createTrip('member', 'space-a', input)).resolves.toEqual(saved);
  expect(table).toHaveBeenCalledExactlyOnceWith('trips');
  expect(query.insert).toHaveBeenCalledExactlyOnceWith(payload);
});

describe('Shared edits', () => {
  it('sends only modified entry fields, preserves the other member’s newer values, and uses UPDATE', async () => {
    const saved = { ...original, title: 'Art museum', address: '456 Main', notes: null };
    query.maybeSingle.mockResolvedValue({ data: saved, error: null });
    await expect(editTripEntry('trip', 'entry', original, { ...original, title: 'Art museum', notes: null })).resolves.toEqual(saved);
    expect(table).toHaveBeenCalledWith('trip_entries');
    expect(query.update).toHaveBeenCalledExactlyOnceWith({ title: 'Art museum', notes: null });
    expect(query.eq.mock.calls).toEqual([['id', 'entry'], ['trip_id', 'trip']]);
  });
  it('reports a concurrent delete even if the draft was unchanged', async () => {
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(editTripEntry('trip', 'entry', original, { ...original })).rejects.toThrow('This entry has been deleted.');
    expect(query.update).not.toHaveBeenCalled();
    await expect(editTripEntry('trip', 'entry', original, { ...original, address: 'New' })).rejects.toThrow('This entry has been deleted.');
    expect(query.update).toHaveBeenCalledExactlyOnceWith({ address: 'New' });
  });
  it('updates only the trip fields the member changed', async () => {
    const before: TripInput = { name: 'Portland', start_date: '2026-12-01', end_date: '2026-12-08', budget_usd: 200 };
    const after = { ...before, end_date: '2026-12-07' };
    query.maybeSingle.mockResolvedValue({ data: after, error: null });
    await expect(editTrip('trip', before, after)).resolves.toEqual(after);
    expect(table).toHaveBeenCalledWith('trips');
    expect(query.update).toHaveBeenCalledExactlyOnceWith({ end_date: '2026-12-07' });
    expect(query.eq).toHaveBeenCalledExactlyOnceWith('id', 'trip');
  });
});

it('rejects every trip mutation before creating a Supabase request while offline', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  const trip: TripInput = { name: 'Portland', start_date: '2026-12-01', end_date: '2026-12-08', budget_usd: null };
  try {
    const results = await Promise.allSettled([
      createTrip('member', 'space-a', trip), editTrip('trip', trip, trip), deleteTrip('trip'),
      createTripEntry('trip', 'member', original), editTripEntry('trip', 'entry', original, original), deleteTripEntry('trip', 'entry'),
    ]);
    expect(results.map(result => result.status)).toEqual(Array(6).fill('rejected'));
    expect(table).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
