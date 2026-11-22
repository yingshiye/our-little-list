import { afterEach, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it.each(['not-a-url', 'ftp://example.com', 'https://', 'javascript:alert(1)'])('shows configuration error for invalid URL %s', async url => {
  vi.stubEnv('VITE_SUPABASE_URL', url);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-only-key');
  const { supabase } = await import('./supabase');
  expect(supabase).toBeNull();
  const { default: App } = await import('../App');
  const html = renderToString(<MemoryRouter><App /></MemoryRouter>);
  expect(html).toContain('Supabase is not configured.');
});

it.each(['https://project.supabase.co/rest/v1/', 'https://project.supabase.co/', 'https://project.supabase.co/auth/v1?x=1#fragment'])('normalizes Supabase origin %s', async url => {
  const { normalizeSupabaseUrl } = await import('./supabase');
  expect(normalizeSupabaseUrl(url)).toBe('https://project.supabase.co');
});
