import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import type { AccountAuthPort } from '../../../../core/account/account-auth-port';
import type { ProfilePort } from '../../../../core/account/profile-data';
import { ProfileRows } from '../../../../core/repositories/profile-rows';
import { profile } from '../settings.fixture';
import { settingsProfileData } from './profile-data';

describe('Settings profile writes bound to the displayed account', () => {
  afterEach(teardownTestDatabase);
  const ownerId = 'aaaaaaaaaaaaaaa';
  const lease = { ownerId, generation: 'one', isCurrent: () => true };
  const binding = { ownerId, generation: 'one', reason: '' };
  const identity = { id: ownerId, username: 'an', name: 'An' };
  const auth: Pick<AccountAuthPort, 'identity' | 'rename'> = {
    identity: async () => ({ identity, generation: 'one' }),
    rename: async () => {
      throw Error('Unexpected rename');
    },
  };
  const date = new Date(2026, 10, 28);

  it('keeps an update on the existing writer and lets the outer transaction roll it back', async () => {
    const db = await createTestDatabase();
    const rows = new ProfileRows(db, null);
    await rows.insert(profile, date);
    const native = jasmine.createSpyObj<ProfilePort>('profile', ['binding', 'apply']);
    const api = settingsProfileData(lease, {
      auth,
      profile: native,
      authority: async () => binding,
      writer: async () => db,
    });
    await expectAsync(
      db.withTransaction(async () => {
        const after = await api.update({ height_cm: 177, target_protein: 134 }, date);
        expect(after?.height_cm).toBe(177);
        expect(after?.target_protein).toBe(134);
        expect(after?.protein_target_mode).toBe('manual');
        expect(native.apply).not.toHaveBeenCalled();
        throw Error('roll back');
      }),
    ).toBeRejectedWithError('roll back');
    expect((await rows.getProfile())?.height_cm).toBe(profile.height_cm);
  });

  it('writes the native patch once, returns the stored row, and rejects a stale read receipt', async () => {
    const db = await createTestDatabase();
    const native = jasmine.createSpyObj<ProfilePort>('profile', ['binding', 'apply']);
    native.binding.and.resolveTo(binding);
    let stored = { ...profile };
    native.apply.and.callFake(async ({ command }) => {
      if (command.op === 'update') {
        stored = { ...stored, ...command.data };
        return { ...binding, value: null };
      }
      return { ...binding, value: stored };
    });
    const api = settingsProfileData(lease, {
      auth,
      profile: native,
      authority: async () => binding,
      writer: async () => db,
    });
    expect((await api.update({ height_cm: 180 }, date))?.height_cm).toBe(180);
    expect(native.apply.calls.allArgs().map(([call]) => call.command.op)).toEqual([
      'update',
      'get',
    ]);
    native.apply.and.resolveTo({ ...binding, generation: 'two', value: stored });
    await expectAsync(api.read()).toBeRejected();
  });

  it('preserves a rename failure and rejects a result returned after reauthentication', async () => {
    const db = await createTestDatabase();
    const native = jasmine.createSpyObj<ProfilePort>('profile', ['binding', 'apply']);
    let generation = 'one';
    const rename = jasmine.createSpy<AccountAuthPort['rename']>();
    const api = settingsProfileData(lease, {
      auth: { identity: async () => ({ identity, generation }), rename },
      profile: native,
      authority: async () => binding,
      writer: async () => db,
    });
    rename.and.resolveTo({
      error: { status: 403, code: 'expired', message: 'Hết phiên', field: '' },
    });
    await expectAsync(api.rename('Bình')).toBeRejectedWith(
      jasmine.objectContaining({ status: 403 }),
    );
    rename.and.callFake(async () => {
      generation = 'two';
      return { identity: { ...identity, name: 'Bình' }, generation: 'one' };
    });
    await expectAsync(api.rename('Bình')).toBeRejected();
    await expectAsync(api.rename('Lan')).toBeRejected();
    expect(rename).toHaveBeenCalledTimes(2);
  });
});
