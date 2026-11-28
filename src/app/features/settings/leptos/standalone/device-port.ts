import { toastController } from '@ionic/core';
import { defineCustomElement as defineToast } from '@ionic/core/components/ion-toast';
import { nativeAuthPort } from '../../../../core/account/native-auth-port';
import { databaseAuthority } from '../../../../core/account/native-profile';
import { nativeAccount } from '../../../../core/account/native-account';
import type { SyncController } from '../../../../core/account/sync-controller';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { rawGroq } from '../../../../core/services/ai/groq-platform';
import { notificationPatch } from '../../../../core/services/notifications/notification-preferences';
import {
  capLocalNotifications,
  nativeReminderPlan,
  reconcileReminderPlan,
} from '../../../../core/services/notifications/reminder-executor';
import type { SettingsHomePort } from './home';
import type { SettingsProfileData, SettingsLease } from './profile-data';

interface Host {
  sync: SyncController;
  navigate: SettingsHomePort['navigate'];
  back: SettingsHomePort['back'];
  profileSaved(profile: UserProfile): void | Promise<void>;
  workoutEnabled(enabled: boolean): void;
  refreshReminders(granted?: true, stillOwner?: () => Promise<boolean>): Promise<void>;
  replaceAccount(): void;
}

export async function finishSettingsSignOut(replaceAccount: () => void): Promise<void> {
  const signedOut = async (): Promise<boolean> => {
    const reply = await nativeAuthPort.identity();
    return 'identity' in reply && reply.identity === null;
  };
  if (!(await signedOut())) return;
  localStorage.removeItem('mealplan.account.v2');
  localStorage.removeItem('mealplan.session.v1');
  await reconcileReminderPlan(
    () =>
      nativeReminderPlan({
        profile: null,
        granted: false,
        workoutEnabled: false,
        days: [],
      }),
    signedOut,
  ).catch(() => undefined);
  if (await signedOut()) replaceAccount();
}

export function settingsDevicePort(
  lease: SettingsLease,
  profile: SettingsProfileData,
  host: Host,
  authority: typeof databaseAuthority = databaseAuthority,
): SettingsHomePort {
  const binding = { ownerId: lease.ownerId, generation: lease.generation };
  const maySchedule = async (): Promise<boolean> => {
    if (!lease.isCurrent()) return false;
    const bound = await authority(lease.ownerId).catch((error: unknown) => {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (
        typeof code === 'string' &&
        ['profile_session_changed', 'profile_session_revoked', 'profile_session_required'].includes(
          code,
        )
      )
        return null;
      throw error;
    });
    return (
      bound !== null &&
      lease.isCurrent() &&
      bound.ownerId === lease.ownerId &&
      bound.generation === lease.generation &&
      typeof bound.reason === 'string' &&
      bound.reason !== 'session_revoked'
    );
  };
  const refreshOwned = async (granted?: true): Promise<void> => {
    if (await maySchedule()) await host.refreshReminders(granted, maySchedule);
  };
  const valid = async <T>(request: () => Promise<T>): Promise<T> => {
    await profile.identity();
    const reply = await request();
    await profile.identity();
    return reply;
  };
  const deviceError = (reason: string): Error => Object.assign(Error(reason), { code: reason });
  return {
    isCurrent: lease.isCurrent,
    navigate: host.navigate,
    back: host.back,
    refreshStatus: () => host.sync.refreshStatus(true),
    sync: () => host.sync.transfer('sync', null, true),
    resolve: (server) => host.sync.transfer('resolve', server, true),
    resolveWorkout: (choices) => host.sync.transfer('workout', choices, true),
    listDevices: () =>
      valid(async () => {
        const reply = await nativeAccount.listDeviceSessions(binding);
        if (reply.reason === 'account_changed') return null;
        if (reply.reason) throw deviceError(reply.reason);
        return reply.devices ?? [];
      }),
    revokeDevice: (id) =>
      valid(async () => {
        const reply = await nativeAccount.revokeDeviceSession({ ...binding, id });
        if (reply.reason === 'account_changed') return false;
        if (reply.reason) throw deviceError(reply.reason);
        return true;
      }),
    permission: () =>
      valid(async () => (await capLocalNotifications.checkPermissions()).display === 'granted'),
    requestPermission: () =>
      valid(async () => (await capLocalNotifications.requestPermissions()).display === 'granted'),
    saveNotification: async (key, enabled) => {
      if (key === 'workout') {
        await profile.identity();
        const preference = 'mealplan.workout-reminder.v1:' + lease.ownerId;
        if (enabled) localStorage.setItem(preference, '1');
        else localStorage.removeItem(preference);
        host.workoutEnabled(enabled);
        return;
      }
      const saved = await profile.update(notificationPatch(key, enabled));
      if (saved && lease.isCurrent()) await host.profileSaved(saved);
    },
    refreshReminders: refreshOwned,
    refreshAfterSave: refreshOwned,
    configureGroq: () => valid(() => rawGroq.configure(binding)),
    removeGroq: () => valid(() => rawGroq.clear(binding)),
    clearSession: async () => {
      await profile.identity();
      await nativeAccount.clear(binding);
    },
    finishSignOut: () => finishSettingsSignOut(host.replaceAccount),
    toast: async (message, duration) => {
      if (!lease.isCurrent()) return;
      defineToast();
      const toast = await toastController.create({ message, duration, position: 'bottom' });
      if (lease.isCurrent()) await toast.present();
      else toast.remove();
    },
  };
}
