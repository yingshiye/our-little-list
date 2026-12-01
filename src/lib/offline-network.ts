export const offlineFallbackDelay = 3_000;

export function browserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isNetworkError(error: unknown) {
  if (error && typeof error === 'object') {
    if ('name' in error && ['AuthRetryableFetchError', 'AbortError', 'TimeoutError'].includes(String(error.name))) return true;
    if ('status' in error && typeof error.status === 'number') {
      // An anonymous request can be denied just as the auth client recovers.
      if (error.status === 401 && 'code' in error && error.code === '42501') return true;
      return error.status === 0 || error.status >= 500;
    }
    if ('message' in error) error = error.message;
  }
  return typeof error === 'string' && /network|failed to fetch|fetch failed|load failed|connection|timed? ?out|^offline$/i.test(error);
}

export function isCredentialError(error: unknown) {
  if (isNetworkError(error)) return false;
  if (error && typeof error === 'object') {
    if ('status' in error && error.status === 401) return true;
    if ('code' in error && typeof error.code === 'string' && [
      'bad_jwt', 'refresh_token_not_found', 'refresh_token_already_used',
      'session_not_found', 'session_expired', 'PGRST301', 'PGRST303',
    ].includes(error.code)) return true;
    if ('message' in error) error = error.message;
  }
  return typeof error === 'string' && /invalid refresh token|jwt (?:has |is )?expired|invalid jwt|auth session missing|^401\b/i.test(error);
}

export function requireOnline() {
  if (browserOffline()) throw new Error('Offline');
}
