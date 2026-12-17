import { beforeEach, expect, it, vi } from 'vitest';
import { createInvite, createSpace, redeemInvite, revokeInvite } from './spaces';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { rpc } }));

beforeEach(() => {
  vi.resetAllMocks();
});

it('creates a space and returns its ID', async () => {
  rpc.mockResolvedValue({ data: 'space-a', error: null });
  await expect(createSpace('Space A')).resolves.toBe('space-a');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('create_space', { p_name: 'Space A' });
});

it('returns the invite code from the creation RPC', async () => {
  rpc.mockResolvedValue({ data: 'ABCD-EFGH', error: null });
  await expect(createInvite('space-a')).resolves.toBe('ABCD-EFGH');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('create_invite', { p_space_id: 'space-a' });
});

it('passes the entered code to the redemption RPC and returns the joined space ID', async () => {
  rpc.mockResolvedValue({ data: 'space-a', error: null });
  await expect(redeemInvite('abcd-efgh')).resolves.toBe('space-a');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('redeem_invite', { p_code: 'abcd-efgh' });
});

it('revokes an invite when the void RPC succeeds', async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  await expect(revokeInvite('space-a')).resolves.toBeUndefined();
  expect(rpc).toHaveBeenCalledExactlyOnceWith('revoke_invite', { p_space_id: 'space-a' });
});

it('maps null redemption to one generic message', async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  await expect(redeemInvite('ABCD-EFGH')).rejects.toThrow(
    /^Could not redeem the invite code\. Please try again\.$/,
  );
});

it.each([
  ['IV001', 'Verify your email to continue.'],
  ['IV002', 'Enter a space name between 1 and 80 characters.'],
  ['IV003', 'You already belong to a space.'],
  ['IV004', 'You can create up to three spaces.'],
])('maps creation error %s to a readable message', async (code, message) => {
  rpc.mockResolvedValue({ error: { code, message: 'Database detail' } });
  await expect(createSpace('Space A')).rejects.toThrow(message);
});

it('explains when the space has no seats available', async () => {
  rpc.mockResolvedValue({ error: { code: 'IV005', message: 'Database detail' } });
  await expect(createInvite('space-a')).rejects.toThrow('This space is full.');
});

it('explains when too many redemption attempts have been made', async () => {
  rpc.mockResolvedValue({ error: { code: 'IV006', message: 'Database detail' } });
  await expect(redeemInvite('ABCD-EFGH')).rejects.toThrow('Too many invite attempts. Try again later.');
});

it('distinguishes a missing session from a membership denial', async () => {
  const error = { code: '42501', message: 'Database detail' };
  rpc.mockResolvedValueOnce({ error, status: 401 }).mockResolvedValueOnce({ error, status: 403 });
  await expect(revokeInvite('space-a')).rejects.toThrow('Sign in to continue.');
  await expect(revokeInvite('space-a')).rejects.toThrow('You must belong to this space to manage its invites.');
});

it('uses a readable fallback for unexpected RPC errors without exposing their details', async () => {
  rpc.mockResolvedValue({ error: { code: 'XX000', message: 'Database detail' } });
  await expect(redeemInvite('ABCD-EFGH')).rejects.toThrow(
    /^Could not redeem the invite code\. Please try again\.$/,
  );
});
