import { supabase } from './supabase';
import { clearOfflineCache } from './offline-cache';
import { browserOffline, isNetworkError } from './offline-network';
import type { Profile, ProfileInput, SpaceMember } from './types';
export const authSpikePath = '/auth-spike';

export function client() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}
export async function signIn(email: string, password: string) {
  const { error } = await client().auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function signInWithGoogle() {
  const { error } = await client().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}${authSpikePath}` },
  });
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
export class MultipleSpacesError extends Error {
  constructor() {
    super('This account belongs to more than one space.');
  }
}

export async function loadAccount(userId: string) {
  const { data: memberships, error, status } = await client().from('space_members')
    .select('space_id').eq('user_id', userId).limit(2);
  if (error) throw await postgrestError(error, status);
  if (memberships.length > 1) throw new MultipleSpacesError();
  const nonmember = { member: false, spaceId: null, spaceName: null, members: [], profile: null, partner: null } as const;
  if (!memberships.length) return nonmember;

  const spaceId: string = memberships[0].space_id;
  const [space, members] = await Promise.all([
    client().from('spaces').select('name').eq('id', spaceId).maybeSingle(),
    client().from('space_members').select('*').eq('space_id', spaceId).order('user_id'),
  ]);
  if (space.error) throw await postgrestError(space.error, space.status);
  if (members.error) throw await postgrestError(members.error, members.status);

  const roster = members.data as SpaceMember[];
  if (!space.data || !roster.some(member => member.user_id === userId)) return nonmember;
  const { data, error: profileError, status: profileStatus } = await client().from('profiles')
    .select('*').in('user_id', roster.map(member => member.user_id));
  if (profileError) throw await postgrestError(profileError, profileStatus);
  const profiles = data as Profile[];
  const partnerId = roster.find(member => member.user_id !== userId)?.user_id;
  return {
    member: true as const, spaceId, spaceName: space.data.name as string, members: roster,
    profile: profiles.find(profile => profile.user_id === userId) ?? null,
    partner: profiles.find(profile => profile.user_id === partnerId) ?? null,
  };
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
