import { supabase } from './supabase';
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
  const { error } = await client().auth.signOut(scope ? { scope } : undefined);
  if (error) throw error;
}
export async function loadAccount(userId: string) {
  const { data: member, error, status } = await client().from('members').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) throw Object.assign(error, { status });
  if (!member) return { member: false, profile: null, partner: null };
  const { data, error: profileError, status: profileStatus } = await client().from('profiles').select('*');
  if (profileError) throw Object.assign(profileError, { status: profileStatus });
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
