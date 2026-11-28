import type { SyncController } from '../../../../core/account/sync-controller';
import { profile } from '../settings.fixture';
import { settingsDevicePort } from './device-port';
import type { SettingsProfileData } from './profile-data';

describe('Settings reminder preference publication', () => {
  it('finishes publishing the persisted row before the reminder engine can refresh', async () => {
    const data = jasmine.createSpyObj<SettingsProfileData>('profile', ['update']);
    const updated = { ...profile, notif_lunch: 1 };
    data.update.and.resolveTo(updated);
    let entered!: () => void;
    let publish!: () => void;
    const reading = new Promise<void>((resolve) => (entered = resolve));
    const ready = new Promise<void>((resolve) => (publish = resolve));
    const events: string[] = [];
    const port = settingsDevicePort(
      { ownerId: 'aaaaaaaaaaaaaaa', generation: 'one', isCurrent: () => true },
      data,
      {
        sync: jasmine.createSpyObj<SyncController>('sync', ['refreshStatus', 'transfer']),
        back: () => undefined,
        navigate: () => undefined,
        workoutEnabled: () => undefined,
        replaceAccount: () => undefined,
        refreshReminders: async () => {
          events.push('scheduled');
        },
        profileSaved: async (value) => {
          expect(value).toBe(updated);
          entered();
          await ready;
          events.push('published');
        },
      },
      async (ownerId) => ({ ownerId, generation: 'one', reason: '' }),
    );
    const operation = port.saveNotification('lunch', true).then(() => port.refreshReminders(true));
    await reading;
    await Promise.resolve();
    expect(events).toEqual([]);
    publish();
    await operation;
    expect(data.update).toHaveBeenCalledOnceWith({ notif_lunch: 1 });
    expect(events).toEqual(['published', 'scheduled']);
  });
  it('retains expired offline reminders and rejects a revoked or replaced login before scheduling', async () => {
    const ownerId = 'aaaaaaaaaaaaaaa';
    let rejection: string | undefined;
    let generation = 'one',
      reason = 'session_expired';
    const refreshReminders = jasmine.createSpy('refresh').and.resolveTo();
    const port = settingsDevicePort(
      { ownerId, generation: 'one', isCurrent: () => true },
      jasmine.createSpyObj<SettingsProfileData>('profile', ['identity']),
      {
        sync: jasmine.createSpyObj<SyncController>('sync', ['transfer']),
        back: () => undefined,
        navigate: () => undefined,
        profileSaved: () => undefined,
        workoutEnabled: () => undefined,
        replaceAccount: () => undefined,
        refreshReminders,
      },
      async () => {
        if (rejection) throw Object.assign(Error('Binding unavailable'), { code: rejection });
        return { ownerId, generation, reason };
      },
    );
    await port.refreshAfterSave(true);
    expect(refreshReminders).toHaveBeenCalledTimes(1);
    const check = refreshReminders.calls.mostRecent().args[1] as () => Promise<boolean>;
    expect(await check()).toBeTrue();
    reason = 'session_revoked';
    expect(await check()).toBeFalse();
    await port.refreshAfterSave(true);
    generation = 'two';
    reason = '';
    await port.refreshAfterSave(true);
    expect(refreshReminders).toHaveBeenCalledTimes(1);
    rejection = 'profile_session_changed';
    expect(await check()).toBeFalse();
    rejection = 'profile_storage_error';
    await expectAsync(check()).toBeRejected();
  });
});
