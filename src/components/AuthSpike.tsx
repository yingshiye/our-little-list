import { useEffect, useState } from 'react';
import { signInWithGoogle, signOut } from '../lib/account';
import { supabase } from '../lib/supabase';

// Temporary diagnostic. Remove when milestone 3 is finished.
export function AuthSpike() {
  const [sessionStatus, setSessionStatus] = useState(supabase ? 'Checking session...' : 'Supabase is not configured.');
  const [error, setError] = useState('');
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches
    || (window.navigator as Navigator & { standalone?: boolean }).standalone;
  const { origin, pathname, search, hash } = window.location;
  const currentUrl = `${origin}${pathname}${search ? '?[redacted]' : ''}${hash ? '#[redacted]' : ''}`;

  useEffect(() => {
    if (!supabase) return;
    const { auth } = supabase;
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout>;

    async function readSession() {
      try {
        const { data, error } = await auth.getSession();
        if (error) throw error;
        if (active) setSessionStatus(data.session ? data.session.user.email ?? 'Signed in without an email' : 'Signed out');
      } catch {
        if (active) setSessionStatus('Could not read the session.');
      }
    }

    const { data: { subscription } } = auth.onAuthStateChange(() => {
      // Wait for Supabase to release its auth lock before reading the session.
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { void readSession(); }, 0);
    });
    void readSession();
    return () => {
      active = false;
      clearTimeout(refreshTimer);
      subscription.unsubscribe();
    };
  }, []);

  return <main className="paper narrow">
    <h1>Google sign-in diagnostic</h1>
    <dl>
      <dt>Supabase session</dt><dd aria-live="polite">{sessionStatus}</dd>
      <dt>Installed PWA</dt><dd>{standalone ? 'Yes' : 'No'}</dd>
      <dt>Current URL</dt><dd>{currentUrl}</dd>
    </dl>
    <button type="button" className="primary" onClick={() => {
      setError('');
      void signInWithGoogle().catch(() => setError('Sign-in did not finish. Try again.'));
    }}>Continue with Google</button>
    <button type="button" onClick={() => {
      setError('');
      void signOut('local').catch(() => setError('Could not sign out. Try again.'));
    }}>Sign out (local)</button>
    {error && <p role="alert">{error}</p>}
  </main>;
}
