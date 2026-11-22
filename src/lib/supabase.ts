import { createClient } from '@supabase/supabase-js';

export function normalizeSupabaseUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Invalid Supabase URL.');
  return parsed.origin;
}

function configuredClient() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    return createClient(normalizeSupabaseUrl(url), key);
  } catch {
    // Invalid configuration must reach the same error page as missing variables.
    return null;
  }
}

export const supabase = configuredClient();
