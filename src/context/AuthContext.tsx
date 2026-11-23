import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { loadAccount } from '../lib/account';
import { useSlowLoad } from '../components/Loading';
import type { Profile } from '../lib/types';
export type AuthState = { loading: boolean; userId: string | null; member: boolean; profile: Profile | null; partner: Profile | null; error: string };
export const initialAuth: AuthState = { loading: true, userId: null, member: false, profile: null, partner: null, error: '' };
export const AuthContext = createContext<{ state: AuthState; setProfile: (p: Profile) => void; retry: () => void; slow?: boolean } | null>(null);
function hasLoadedAccount(state: AuthState, userId: string | null) {
  return userId !== null && state.userId === userId && !state.loading && !state.error;
}
function isCredentialError(error: unknown) {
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
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => supabase ? initialAuth : { ...initialAuth, loading: false, error: 'Supabase is not configured.' });
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowLoad(state.loading, attempt);
  useEffect(() => {
    if (!supabase) { setState({ ...initialAuth, loading: false, error: 'Supabase is not configured.' }); return; }
    const { auth } = supabase;
    let active = true;
    let version = 0;
    function fail(error: unknown, userId: string | null, current: number, message: string) {
      if (!active || current !== version) return;
      if (isCredentialError(error)) {
        version++;
        void auth.signOut({ scope: 'local' }).catch(() => {});
        setState({ ...initialAuth, loading: false });
        return;
      }
      setState(previous => hasLoadedAccount(previous, userId)
        ? previous
        : { ...initialAuth, userId, loading: false, error: message });
    }
    async function resolve(userId: string | null) {
      const current = ++version;
      // Supabase can re-confirm the same session when the tab becomes visible.
      setState(previous => hasLoadedAccount(previous, userId) ? previous : { ...initialAuth, userId });
      try {
        const account = userId ? await loadAccount(userId) : { member: false, profile: null, partner: null };
        if (active && current === version) setState({ ...initialAuth, ...account, userId, loading: false });
      } catch (error) {
        fail(error, userId, current, error instanceof Error ? error.message : 'Could not load your account.');
      }
    }
    // getSession handles the initial snapshot, including any refresh error.
    // Keep async database work outside the auth callback's lock.
    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      setTimeout(() => { if (active) void resolve(session?.user.id ?? null); }, 0);
    });
    const snapshotVersion = version;
    void auth.getSession().then(({ data, error }) => {
      if (!active || version !== snapshotVersion) return;
      if (error) fail(error, null, snapshotVersion, error.message);
      else void resolve(data.session?.user.id ?? null);
    }).catch(error => { fail(error, null, snapshotVersion, String(error)); });
    return () => { active = false; subscription.unsubscribe(); };
  }, [attempt]);
  function retry() {
    setState(initialAuth);
    setAttempt(n => n + 1);
  }
  return <AuthContext.Provider value={{ state, slow, setProfile: profile => setState(s => ({ ...s, profile })), retry }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider is required');
  return context;
}
