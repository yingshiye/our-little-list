import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { loadAccount } from '../lib/account';
import type { Profile } from '../lib/types';
export type AuthState = { loading: boolean; userId: string | null; member: boolean; profile: Profile | null; partner: Profile | null; error: string };
export const initialAuth: AuthState = { loading: true, userId: null, member: false, profile: null, partner: null, error: '' };
export const AuthContext = createContext<{ state: AuthState; setProfile: (p: Profile) => void; retry: () => void } | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => supabase ? initialAuth : { ...initialAuth, loading: false, error: 'Supabase is not configured.' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!supabase) { setState({ ...initialAuth, loading: false, error: 'Supabase is not configured.' }); return; }
    let active = true;
    let version = 0;
    async function resolve(userId: string | null) {
      const current = ++version;
      setState({ ...initialAuth, userId });
      try {
        const account = userId ? await loadAccount(userId) : { member: false, profile: null, partner: null };
        if (active && current === version) setState({ ...initialAuth, ...account, userId, loading: false });
      } catch (error) {
        if (active && current === version) setState({ ...initialAuth, userId, loading: false, error: error instanceof Error ? error.message : 'Could not load your account.' });
      }
    }
    // Keep async database work outside the auth callback's lock.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => { setTimeout(() => { if (active) void resolve(session?.user.id ?? null); }, 0); });
    const snapshotVersion = version;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || version !== snapshotVersion) return;
      if (error) setState({ ...initialAuth, loading: false, error: error.message });
      else void resolve(data.session?.user.id ?? null);
    }).catch(error => { if (active && version === snapshotVersion) setState({ ...initialAuth, loading: false, error: String(error) }); });
    return () => { active = false; subscription.unsubscribe(); };
  }, [attempt]);
  return <AuthContext.Provider value={{ state, setProfile: profile => setState(s => ({ ...s, profile })), retry: () => setAttempt(n => n + 1) }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider is required');
  return context;
}
