import { createClient } from '@supabase/supabase-js';

export function normalizeSupabaseUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Invalid Supabase URL.');
  return parsed.origin;
}

let sessionStorageKey: string | undefined;

export function storedSessionUserId(): string | null {
  try {
    if (!sessionStorageKey) return null;
    const session = JSON.parse(localStorage.getItem(sessionStorageKey) ?? 'null');
    if (typeof session?.access_token === 'string' && session.access_token
      && typeof session.refresh_token === 'string' && session.refresh_token
      && typeof session.expires_at === 'number' && Number.isFinite(session.expires_at)
      && typeof session.user?.id === 'string' && session.user.id) return session.user.id;
  } catch {
    // The SDK may have cleared the session, or local storage may be unavailable.
  }
  return null;
}

function configuredClient() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const origin = normalizeSupabaseUrl(url);
    // Keep the SDK's existing key so installations retain their current sessions.
    sessionStorageKey = `sb-${new URL(origin).hostname.split('.')[0]}-auth-token`;
    return createClient(origin, key, { auth: { storageKey: sessionStorageKey } });
  } catch {
    // Invalid configuration must reach the same error page as missing variables.
    return null;
  }
}

export const supabase = configuredClient();
