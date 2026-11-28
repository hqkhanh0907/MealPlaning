import { environment } from '../../../../../environments/environment';
import type { AccountAuthPort, AccountReply } from '../../../../core/account/account-auth-port';
import type { AccountIdentity } from '../../../../core/account/account-session';
import { accountNameError } from '../../../../core/account/account-name';
import { accountData } from '../../../../core/account/bound-data';
import { nativeAuthPort } from '../../../../core/account/native-auth-port';
import { databaseAuthority, nativeProfile } from '../../../../core/account/native-profile';
import type { ProfileCommand, ProfilePort } from '../../../../core/account/profile-data';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { ProfileRows } from '../../../../core/repositories/profile-rows';
import type { Database } from '../../../../core/services/database/database';
import { documentAccountDatabase } from '../../../../core/services/database/document-account-database';
import { localIsoDate } from '../../../../core/utils/local-date';

export interface SettingsLease {
  ownerId: string;
  generation: string;
  isCurrent(): boolean;
}

interface ProfilePlatform {
  auth: Pick<AccountAuthPort, 'identity' | 'rename'>;
  profile: ProfilePort;
  authority: typeof databaseAuthority;
  writer(lease: SettingsLease): Promise<Database>;
}
type SignedIn = Extract<AccountReply, { generation: string }>;
export interface SettingsProfileData {
  identity(): Promise<SignedIn>;
  read(): Promise<UserProfile | null>;
  update(data: Partial<UserProfile>, today?: Date): Promise<UserProfile | null>;
  rename(name: string): Promise<AccountIdentity>;
}

const device: ProfilePlatform = {
  auth: nativeAuthPort,
  profile: nativeProfile,
  authority: databaseAuthority,
  writer: (lease) =>
    documentAccountDatabase(
      environment.dbName.replace(/\.db$/, '') + '_' + lease.ownerId,
      lease.ownerId,
      lease.generation,
    ).accountWriter(),
};

export function settingsProfileData(
  lease: SettingsLease,
  io: ProfilePlatform = device,
): SettingsProfileData {
  const owner = { id: lease.ownerId };
  const current = (): typeof owner | null => (lease.isCurrent() ? owner : null);
  const changed = (): Error => Object.assign(Error('Tài khoản đã thay đổi.'), { status: 401 });
  let pending = Promise.resolve();

  async function check(): Promise<void> {
    if (!lease.isCurrent()) throw changed();
    const binding = await io.authority(lease.ownerId);
    if (
      !lease.isCurrent() ||
      binding.ownerId !== lease.ownerId ||
      binding.generation !== lease.generation ||
      typeof binding.reason !== 'string' ||
      binding.reason === 'session_revoked'
    )
      throw changed();
  }

  function inOrder<T>(work: () => Promise<T>): Promise<T> {
    const next = pending.then(work);
    pending = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function identity(): Promise<SignedIn> {
    if (!lease.isCurrent()) throw changed();
    const reply = await io.auth.identity();
    if ('error' in reply) throw Object.assign(Error(reply.error.message), reply.error);
    if (
      !lease.isCurrent() ||
      !('generation' in reply) ||
      reply.generation !== lease.generation ||
      reply.identity.id !== lease.ownerId
    )
      throw changed();
    return reply;
  }

  async function read(): Promise<UserProfile | null> {
    await check();
    let writer = await io.writer(lease);
    if (!writer.hasActiveTransaction) {
      const result = await accountData<UserProfile | null, ProfileCommand>(
        current,
        { op: 'get' },
        io.profile,
        'profile',
        lease.generation,
      );
      writer = await writer.accountWriter();
      if (result.native && !writer.hasActiveTransaction) {
        await check();
        return result.value;
      }
    }
    await check();
    const row = await new ProfileRows(writer, null).getProfile();
    await check();
    return row;
  }

  return {
    identity,
    read: () => inOrder(read),
    update: (data: Partial<UserProfile>, today = new Date()) =>
      inOrder(async () => {
        await check();
        const db = await io.writer(lease);
        if (!db.hasActiveTransaction) {
          const reply = await accountData<null, ProfileCommand>(
            current,
            { op: 'update', today: localIsoDate(today), data },
            io.profile,
            'profile',
            lease.generation,
          );
          if (reply.native) return read();
        }
        await check();
        const writer = await db.accountWriter();
        await writer.withTransaction(async () => {
          await check();
          await new ProfileRows(writer, null).update(data, today);
          await check();
        });
        return read();
      }),
    rename: (name: string) =>
      inOrder(async () => {
        const invalid = accountNameError(name);
        if (invalid) throw Object.assign(Error(invalid), { status: 400 });
        await identity();
        const reply = await io.auth.rename({
          ownerId: lease.ownerId,
          generation: lease.generation,
          name,
        });
        if ('error' in reply) throw Object.assign(Error(reply.error.message), reply.error);
        if (
          !('generation' in reply) ||
          reply.generation !== lease.generation ||
          reply.identity.id !== lease.ownerId
        )
          throw changed();
        return (await identity()).identity;
      }),
  };
}
