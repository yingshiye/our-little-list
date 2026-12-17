import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadAccount, MultipleSpacesError, signInWithGoogle } from './account';

const db = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  limit: vi.fn(),
  order: vi.fn(),
  maybeSingle: vi.fn(),
  in: vi.fn(),
}));
const signInWithOAuth = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { from: db.from, auth: { signInWithOAuth } } }));

beforeEach(() => {
  vi.resetAllMocks();
  db.from.mockReturnValue(db);
  db.select.mockReturnValue(db);
  db.eq.mockReturnValue(db);
});

afterEach(() => vi.unstubAllGlobals());

it('starts Google sign-in with a callback on the current origin', async () => {
  const location = new URL('https://notebook.example:8443/auth-spike?next=https://other.example');
  vi.stubGlobal('window', { location });
  signInWithOAuth.mockResolvedValue({ error: null });

  await signInWithGoogle();

  expect(signInWithOAuth).toHaveBeenCalledExactlyOnceWith({
    provider: 'google',
    options: { redirectTo: `${location.origin}/auth-spike` },
  });
});

it('throws the OAuth error returned by Supabase', async () => {
  vi.stubGlobal('window', { location: new URL('https://notebook.example/auth-spike') });
  const error = new Error('OAuth request failed');
  signInWithOAuth.mockResolvedValue({ error });

  await expect(signInWithGoogle()).rejects.toBe(error);
});

it('loads the named space, its members, and only a same-space partner', async () => {
  const members = [
    { user_id: 'self', space_id: 'space-a', role: 'member', created_at: '2026-12-16T12:00:00Z' },
    { user_id: 'partner', space_id: 'space-a', role: 'member', created_at: '2026-12-16T12:00:00Z' },
  ];
  const profile = { user_id: 'self', display_name: 'Alice' };
  const partner = { user_id: 'partner', display_name: 'Ben' };
  db.limit.mockResolvedValue({ data: [{ space_id: 'space-a' }], error: null });
  db.maybeSingle.mockResolvedValue({ data: { name: 'Space A' }, error: null });
  db.order.mockResolvedValue({ data: members, error: null });
  db.in.mockResolvedValue({ data: [{ user_id: 'foreign', display_name: 'Clara' }, partner, profile], error: null });

  await expect(loadAccount('self')).resolves.toEqual({
    member: true, spaceId: 'space-a', spaceName: 'Space A', members, profile, partner,
  });
  expect(db.from.mock.calls).toEqual([['space_members'], ['spaces'], ['space_members'], ['profiles']]);
  expect(db.eq.mock.calls).toEqual([['user_id', 'self'], ['id', 'space-a'], ['space_id', 'space-a']]);
  expect(db.in).toHaveBeenCalledExactlyOnceWith('user_id', ['self', 'partner']);
});

it('returns a nonmember account without loading profiles when there is no space', async () => {
  db.limit.mockResolvedValue({ data: [], error: null });
  await expect(loadAccount('self')).resolves.toMatchObject({ member: false, spaceId: null, members: [] });
  expect(db.from).toHaveBeenCalledExactlyOnceWith('space_members');
});

it('fails loudly before loading data when the user belongs to multiple spaces', async () => {
  db.limit.mockResolvedValue({ data: [{ space_id: 'space-a' }, { space_id: 'space-b' }], error: null });
  await expect(loadAccount('self')).rejects.toThrow(MultipleSpacesError);
  expect(db.limit).toHaveBeenCalledExactlyOnceWith(2);
  expect(db.from).toHaveBeenCalledExactlyOnceWith('space_members');
});
