import { client } from './account';

type SpaceRpcArgs = {
  create_space: { p_name: string };
  create_invite: { p_space_id: string };
  redeem_invite: { p_code: string };
  revoke_invite: { p_space_id: string };
};

const operationErrors = {
  create_space: 'Could not create the space. Please try again.',
  create_invite: 'Could not create an invite code. Please try again.',
  redeem_invite: 'Could not redeem the invite code. Please try again.',
  revoke_invite: 'Could not revoke the invite code. Please try again.',
};

const rpcErrors: Record<string, string> = {
  '28000': 'Sign in to continue.',
  '42501': 'You must belong to this space to manage its invites.',
  IV001: 'Verify your email to continue.',
  IV002: 'Enter a space name between 1 and 80 characters.',
  IV003: 'You already belong to a space.',
  IV004: 'You can create up to three spaces.',
  IV005: 'This space is full.',
  IV006: 'Too many invite attempts. Try again later.',
};

async function spaceRpc<Name extends keyof SpaceRpcArgs>(name: Name, args: SpaceRpcArgs[Name]) {
  const { data, error, status } = await client().rpc(name, args);
  if (error) {
    const message = status === 401 ? rpcErrors['28000'] : rpcErrors[error.code];
    throw new Error(message ?? operationErrors[name]);
  }
  return data;
}

export async function createSpace(name: string): Promise<string> {
  return spaceRpc('create_space', { p_name: name });
}

export async function createInvite(spaceId: string): Promise<string> {
  return spaceRpc('create_invite', { p_space_id: spaceId });
}

export async function redeemInvite(code: string): Promise<string> {
  const spaceId = await spaceRpc('redeem_invite', { p_code: code });
  if (spaceId === null) throw new Error(operationErrors.redeem_invite);
  return spaceId;
}

export async function revokeInvite(spaceId: string): Promise<void> {
  await spaceRpc('revoke_invite', { p_space_id: spaceId });
}
