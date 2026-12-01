import { AuthClient, type AuthChangeEvent, type Session } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function authWithExpiredSession(fetch: typeof globalThis.fetch) {
  const storageKey = 'test-auth-session';
  const session = JSON.stringify({
    access_token: 'expired', refresh_token: 'refresh', token_type: 'bearer',
    expires_at: Math.floor(Date.now() / 1000) - 3600, user: { id: 'a' },
  });
  const values = new Map([[storageKey, session]]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const auth = new AuthClient({
    url: 'https://test.invalid/auth/v1', fetch, storage, storageKey,
    autoRefreshToken: false, detectSessionInUrl: false,
  });
  const events: [AuthChangeEvent, Session | null][] = [];
  const { data: { subscription } } = auth.onAuthStateChange((event, data) => { events.push([event, data]); });
  return { auth, events, session, stored: () => storage.getItem(storageKey), subscription };
}

it('Supabase retains the expired local session and emits a null INITIAL_SESSION on retryable fetch failure', async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { auth, events, session, stored, subscription } = authWithExpiredSession(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  try {
    const pending = auth.getSession();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toMatchObject({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0 } });
    expect(events).toEqual([['INITIAL_SESSION', null]]);
    expect(stored()).toBe(session);
  } finally {
    subscription.unsubscribe();
    warn.mockRestore();
  }
});

it('Supabase removes the expired session and emits SIGNED_OUT when the server rejects the refresh token', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { auth, events, stored, subscription } = authWithExpiredSession(vi.fn(async () => new Response(
    JSON.stringify({ error_code: 'refresh_token_not_found', message: 'Refresh token not found' }),
    { status: 400, headers: { 'Content-Type': 'application/json' } },
  )));
  try {
    await auth.getSession();
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toContainEqual(['SIGNED_OUT', null]);
    expect(stored()).toBeNull();
  } finally {
    subscription.unsubscribe();
  }
});
