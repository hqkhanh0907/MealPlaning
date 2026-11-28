import { inject, Injectable, InjectionToken } from '@angular/core';
import { ToastController } from '@ionic/angular/standalone';
import { environment } from '../../../../../environments/environment';
import { AccountRequestError, AccountSession } from '../../../../core/account/account-session';
import { ACCOUNT_AUTH_PORT } from '../../../../core/account/account-auth-port';
import { AccountSync } from '../../../../core/account/account-sync';
import { databaseAuthority } from '../../../../core/account/native-profile';
import type { WorkoutSyncConflict } from '../../../../core/account/workout-sync-conflict';
import { GroqCredentials } from '../../../../core/services/ai/groq-credentials';
import { LocalNotifications } from '../../../../core/services/notifications/local-notifications';
import { notificationPatch } from '../../../../core/services/notifications/notification-preferences';
import { ReminderCoordinator } from '../../../../core/services/notifications/reminder-coordinator';
import { LocalDay } from '../../../../core/stores/local-day';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { finishSettingsSignOut } from './device-port';
import type { SettingsHomePort, SettingsHomeState } from './home';
import type { SettingsLease, SettingsProfileData } from './profile-data';

type Navigation = Pick<SettingsHomePort, 'back' | 'navigate'>;
export const RETAINED_SETTINGS_AUTHORITY = new InjectionToken<typeof databaseAuthority>(
  'Settings database binding',
  {
    providedIn: 'root',
    factory: () => databaseAuthority,
  },
);
export interface RetainedActor {
  ownerId: string;
  generation: string;
}

@Injectable()
export class RetainedSettingsPorts {
  signingOut = false;
  private readonly account = inject(AccountSession);
  private readonly auth = inject(ACCOUNT_AUTH_PORT);
  private readonly authority = inject(RETAINED_SETTINGS_AUTHORITY);
  private readonly sync = inject(AccountSync);
  private readonly profiles = inject(ProfileStore);
  private readonly groq = inject(GroqCredentials);
  private readonly notifications = inject(LocalNotifications);
  private readonly reminders = inject(ReminderCoordinator);
  private readonly day = inject(LocalDay);
  private readonly toasts = inject(ToastController);

  hasAccount(): boolean {
    return this.account.current() !== null;
  }
  async signedOut(): Promise<boolean> {
    const reply = await this.auth.identity();
    return !this.hasAccount() && 'identity' in reply && reply.identity === null;
  }

  actor(): RetainedActor | null {
    const ownerId = this.account.current()?.id,
      generation = this.account.nativeGeneration();
    return ownerId &&
      generation &&
      this.account.dataBinding() === JSON.stringify([ownerId, generation])
      ? { ownerId, generation }
      : null;
  }
  matches(actor: RetainedActor): boolean {
    return (
      this.account.current()?.id === actor.ownerId &&
      this.account.nativeGeneration() === actor.generation &&
      this.account.dataBinding() === JSON.stringify([actor.ownerId, actor.generation])
    );
  }
  state(): SettingsHomeState | null {
    const account = this.account.current(),
      actor = this.actor();
    if (!account || !actor) return null;
    return {
      account,
      generation: actor.generation,
      profile: this.profiles.profile(),
      today: this.day.iso(),
      version: environment.appVersion,
      sync: {
        status: this.sync.status(),
        reason: this.sync.reason(),
        lastSync: this.sync.lastSync(),
        workoutConflict: this.sync.workoutConflict(),
      },
      configured: this.groq.configured(),
      groqSupported: this.groq.supported,
      workoutEnabled: this.reminders.workoutEnabled(),
    };
  }
  data(actor: RetainedActor): SettingsProfileData {
    const check = (): void => {
      if (!this.matches(actor))
        throw new AccountRequestError(401, 'Tài khoản đã thay đổi.', 'account_changed');
    };
    const identity: SettingsProfileData['identity'] = async () => {
      check();
      const reply = await this.auth.identity();
      check();
      if ('error' in reply)
        throw new AccountRequestError(reply.error.status, reply.error.message, reply.error.code);
      if (
        !('generation' in reply) ||
        reply.identity.id !== actor.ownerId ||
        reply.generation !== actor.generation
      )
        throw new AccountRequestError(401, 'Tài khoản đã thay đổi.', 'account_changed');
      return reply;
    };
    return {
      identity,
      read: async () => {
        check();
        await this.profiles.loadProfile();
        check();
        return this.profiles.profile();
      },
      update: async (patch) => {
        check();
        await this.profiles.updateProfile(patch);
        check();
        return this.profiles.profile();
      },
      rename: async (name) => {
        check();
        await this.account.updateName(name);
        return (await identity()).identity;
      },
    };
  }
  home(
    lease: SettingsLease,
    nav: Navigation,
    displayedConflict: () => WorkoutSyncConflict | null,
  ): SettingsHomePort {
    const data = this.data(lease);
    const stillOwner = async (): Promise<boolean> => {
      if (!this.matches(lease)) return false;
      try {
        const bound = await this.authority(lease.ownerId);
        return (
          this.matches(lease) &&
          bound.ownerId === lease.ownerId &&
          bound.generation === lease.generation &&
          typeof bound.reason === 'string' &&
          bound.reason !== 'session_revoked'
        );
      } catch {
        return false;
      }
    };
    return {
      isCurrent: lease.isCurrent,
      navigate: nav.navigate,
      back: nav.back,
      refreshStatus: () => this.sync.refreshStatus(),
      sync: () => this.sync.sync(),
      resolve: (value) => this.sync.resolveConflict(value),
      resolveWorkout: (choices) => {
        const current = this.sync.workoutConflict();
        return current && current === displayedConflict()
          ? this.sync.resolveWorkoutConflict(choices)
          : Promise.resolve();
      },
      listDevices: () => this.account.listDeviceSessions(),
      revokeDevice: (id) => this.account.revokeDeviceSession(id),
      permission: () => this.notifications.hasPermission(),
      requestPermission: () => this.notifications.requestPermission(),
      saveNotification: async (key, enabled) => {
        if (key === 'workout') {
          if (!(await stillOwner()))
            throw new AccountRequestError(401, 'Tài khoản đã thay đổi.', 'account_changed');
          this.reminders.setWorkoutEnabled(enabled);
        } else {
          await data.update(notificationPatch(key, enabled));
        }
      },
      refreshReminders: (granted) => this.reminders.refresh(granted),
      refreshAfterSave: async (granted) => {
        if (await stillOwner()) await this.reminders.refresh(granted, stillOwner);
      },
      configureGroq: async () => ({
        cancelled: !(await this.groq.configure()),
        configured: this.groq.configured(),
      }),
      removeGroq: async () => {
        await this.groq.remove();
        return { configured: this.groq.configured() };
      },
      clearSession: async () => {
        this.signingOut = true;
        try {
          await this.account.clear();
        } catch (error) {
          this.signingOut = false;
          throw error;
        }
      },
      finishSignOut: async () => {
        try {
          await finishSettingsSignOut(() => {
            if (!this.account.current()) window.location.replace('/account');
          });
        } finally {
          this.signingOut = false;
        }
      },
      toast: async (message, duration) => {
        const t = await this.toasts.create({ message, duration, position: 'bottom' });
        if (lease.isCurrent()) await t.present();
        else t.remove();
      },
    };
  }
}
