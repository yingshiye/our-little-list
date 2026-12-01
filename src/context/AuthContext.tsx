import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { storedSessionUserId, supabase } from '../lib/supabase';
import { loadAccount } from '../lib/account';
import { clearOfflineCache, offlineCacheEpoch, readCachedAccount, saveCachedAccount } from '../lib/offline-cache';
import { browserOffline, isCredentialError, isNetworkError, offlineFallbackDelay } from '../lib/offline-network';
import { useSlowLoad } from '../components/Loading';
import type { Profile } from '../lib/types';

export type AuthState = { loading: boolean; userId: string | null; member: boolean; profile: Profile | null; partner: Profile | null; error: string; offline?: boolean };
export const initialAuth: AuthState = { loading: true, userId: null, member: false, profile: null, partner: null, error: '' };
export const AuthContext = createContext<{ state: AuthState; setProfile: (p: Profile) => void; retry: () => void; rejectCredentials?: () => void; slow?: boolean } | null>(null);

function hasLoadedAccount(state: AuthState, userId: string | null) {
  return userId !== null && state.userId === userId && !state.loading && !state.error;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => supabase ? initialAuth : { ...initialAuth, loading: false, error: 'Supabase is not configured.' });
  const [attempt, setAttempt] = useState(0);
  const rejectCredentials = useRef<() => void>(() => {});
  const slow = useSlowLoad(state.loading, attempt);
  useEffect(() => {
    if (!supabase) return;
    const { auth } = supabase;
    let active = true;
    let version = 0;
    let userId = storedSessionUserId();
    let timer: ReturnType<typeof setTimeout>;
    let retryTimer: ReturnType<typeof setTimeout>;

    function leave() {
      version++;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      userId = null;
      clearOfflineCache();
      setState({ ...initialAuth, loading: false });
    }
    function invalidateCredentials() {
      leave();
      void auth.signOut({ scope: 'local' }).catch(() => {});
    }
    rejectCredentials.current = invalidateCredentials;
    function fallback(id: string | null, message: string, force: boolean) {
      const cached = id ? readCachedAccount(id) : null;
      setState(previous => {
        if (hasLoadedAccount(previous, id)) return { ...previous, offline: true };
        if (cached) return { ...initialAuth, ...cached, userId: id, loading: false, offline: true };
        if (force || (id && message)) return { ...initialAuth, userId: id, loading: false, offline: true };
        return message ? { ...initialAuth, loading: false, error: message } : previous;
      });
    }
    async function verify(sessionUserId?: string) {
      const current = ++version;
      const cacheEpoch = offlineCacheEpoch();
      clearTimeout(timer);
      clearTimeout(retryTimer);
      if (sessionUserId) userId = sessionUserId;
      if (browserOffline()) {
        fallback(userId, '', true);
        return;
      }
      // Keep the request alive after the deadline so a weak signal can still recover.
      timer = setTimeout(() => {
        if (active && current === version && userId) fallback(userId, '', false);
      }, offlineFallbackDelay);
      try {
        if (!sessionUserId) {
          const { data, error } = await auth.getSession();
          if (!active || current !== version) return;
          if (error) throw error;
          userId = data.session?.user.id ?? null;
        }
        if (!userId) { leave(); return; }
        const id = userId;
        setState(previous => hasLoadedAccount(previous, id) ? previous : { ...initialAuth, userId: id });
        const account = await loadAccount(id);
        if (!active || current !== version || cacheEpoch !== offlineCacheEpoch()) return;
        if (account.member) saveCachedAccount(id, { ...account, member: true });
        else clearOfflineCache(id);
        setState({ ...initialAuth, ...account, userId: id, loading: false });
      } catch (error) {
        if (!active || current !== version) return;
        if (isCredentialError(error)) {
          invalidateCredentials();
        } else {
          const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
            ? error.message : 'Could not load your account.';
          if (isNetworkError(error) || browserOffline()) {
            fallback(userId, message, browserOffline());
            if (userId && !browserOffline() && typeof document !== 'undefined') retryTimer = setTimeout(() => {
              if (current === version && document.visibilityState === 'visible') void verify();
            }, 15_000);
          } else setState(previous => hasLoadedAccount(previous, userId)
            ? previous : { ...initialAuth, userId, loading: false, error: message });
        }
      } finally {
        if (current === version) clearTimeout(timer);
      }
    }

    // Only getSession distinguishes a transient refresh error from a missing session.
    // Start database reads outside the auth listener.
    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      if (event === 'SIGNED_OUT' || !session) { leave(); return; }
      if (userId !== session.user.id) {
        userId = session.user.id;
        version++;
        setState({ ...initialAuth, userId });
      }
      const eventVersion = version;
      setTimeout(() => { if (active && eventVersion === version) void verify(session.user.id); }, 0);
    });
    const reconnect = () => void verify();
    const disconnect = () => {
      version++;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      fallback(userId, '', true);
    };
    const visible = () => { if (document.visibilityState === 'visible') reconnect(); };
    void verify();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', reconnect);
      window.addEventListener('offline', disconnect);
      window.addEventListener('pageshow', reconnect);
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      rejectCredentials.current = () => {};
      clearTimeout(timer);
      clearTimeout(retryTimer);
      subscription.unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', reconnect);
        window.removeEventListener('offline', disconnect);
        window.removeEventListener('pageshow', reconnect);
      }
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible);
    };
  }, [attempt]);
  function retry() {
    setState(previous => previous.member ? previous : initialAuth);
    setAttempt(n => n + 1);
  }
  const accountEpoch = offlineCacheEpoch();
  function setProfile(profile: Profile) {
    if (accountEpoch === offlineCacheEpoch() && state.userId === profile.user_id && state.member) {
      saveCachedAccount(profile.user_id, { member: true, profile, partner: state.partner });
      setState(s => ({ ...s, profile }));
    }
  }
  return <AuthContext.Provider value={{ state, slow, setProfile, retry, rejectCredentials: () => rejectCredentials.current() }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider is required');
  return context;
}
