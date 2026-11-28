import { registerPlugin } from '@capacitor/core';
import type { AccountAuthPort } from './account-auth-port';
import type { DataPort } from './bound-data';
import { nativeAccount } from './native-account';
import type { ProfileCommand } from './profile-data';

export const nativeProfile = registerPlugin<DataPort<ProfileCommand>>('MealPlanProfile');

export async function databaseAuthority(ownerId: string): ReturnType<typeof nativeProfile.binding> {
  try {
    return await nativeProfile.binding({ ownerId });
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'UNIMPLEMENTED')
      throw error;
    const auth =
      registerPlugin<Pick<AccountAuthPort, 'identity' | 'capability'>>('MealPlanAccount');
    if (!(await auth.capability()).supported) throw error;
    const before = await auth.identity();
    if (!('generation' in before) || before.identity.id !== ownerId)
      throw Error('Database account changed.');
    const session = await nativeAccount.session({ renew: false });
    const after = await auth.identity();
    if (
      !('generation' in after) ||
      after.identity.id !== ownerId ||
      after.generation !== before.generation ||
      session.ownerId !== ownerId ||
      typeof session.reason !== 'string'
    )
      throw Error('Database account changed.');
    return { ownerId, generation: after.generation, reason: session.reason };
  }
}
