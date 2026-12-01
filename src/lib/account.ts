import { supabase } from './supabase';
import { clearOfflineCache } from './offline-cache';
import { browserOffline, isNetworkError } from './offline-network';
import type { Profile, ProfileInput } from './types';
export function client() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}
export async function signIn(email: string, password: string) {
  const { error } = await client().auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function signOut(scope?: 'local') {
  const { auth } = client();
  clearOfflineCache();
  const local = scope === 'local' || browserOffline();
  const { error } = await auth.signOut(local ? { scope: 'local' } : undefined);
  if (error && !isNetworkError(error)) throw error;
  if (error && !local) {
    const { error: localError } = await auth.signOut({ scope: 'local' });
    if (localError && !isNetworkError(localError)) throw localError;
  }
}
export async function postgrestError(error: { code: string; message: string }, status: number) {
  // supabase-js can send the anon key after a retryable getSession failure.
  // PostgREST's permission error in that case is not a rejected user credential.
  if (status === 401 && error.code === '42501') {
    const { error: sessionError } = await client().auth.getSession();
    if (isNetworkError(sessionError)) return sessionError;
  }
  return Object.assign(new Error(error.message), error, { status });
}
export async function loadAccount(userId: string) {
  const { data: member, error, status } = await client().from('members').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) throw await postgrestError(error, status);
  if (!member) return { member: false, profile: null, partner: null };
  const { data, error: profileError, status: profileStatus } = await client().from('profiles').select('*');
  if (profileError) throw await postgrestError(profileError, profileStatus);
  const profiles = data as Profile[];
  return { member: true, profile: profiles.find(p => p.user_id === userId) ?? null, partner: profiles.find(p => p.user_id !== userId) ?? null };
}
export function validateProfile(input: ProfileInput) {
  return input.display_name.trim().length >= 1 && input.display_name.trim().length <= 80;
}
export async function saveProfile(userId: string, input: ProfileInput): Promise<Profile> {
  if (!validateProfile(input)) throw new Error('Please enter a name (1–80 characters).');
  const { data, error } = await client().from('profiles').upsert({ ...input, display_name: input.display_name.trim(), user_id: userId }).select().single();
  if (error) throw error;
  return data as Profile;
}
