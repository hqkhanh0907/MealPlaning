import type { AccountIdentity } from '../../../../core/account/account-session';
import type { DeviceSessionSummary } from '../../../../core/account/native-account';
import type { SyncView } from '../../../../core/account/sync-controller';
import type { WorkoutConflictChoices } from '../../../../core/account/workout-sync-conflict';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import type { SlotKey } from '../../../../core/services/notifications/notification-preferences';

export type ReminderKey = SlotKey | 'workout';
export interface SettingsHomeState {
  account: AccountIdentity;
  generation: string;
  profile: UserProfile | null;
  today: string;
  version: string;
  sync: SyncView;
  workoutEnabled: boolean;
  configured: boolean;
  groqSupported: boolean;
}
export interface KeyFeedback {
  configured: boolean;
  cancelled?: boolean;
}
export interface SettingsHomePort {
  isCurrent(): boolean;
  navigate(path: string): Promise<unknown> | void;
  back(): Promise<unknown> | void;
  refreshStatus(): Promise<void>;
  sync(): Promise<void>;
  resolve(server: boolean): Promise<void>;
  resolveWorkout(choices: WorkoutConflictChoices): Promise<void>;
  listDevices(): Promise<DeviceSessionSummary[] | null>;
  revokeDevice(id: string): Promise<boolean>;
  permission(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  saveNotification(key: ReminderKey, enabled: boolean): Promise<void>;
  refreshReminders(granted?: true): Promise<void>;
  refreshAfterSave(granted?: true): Promise<void>;
  configureGroq(): Promise<KeyFeedback>;
  removeGroq(): Promise<KeyFeedback>;
  clearSession(): Promise<void>;
  finishSignOut(): Promise<void>;
  toast(message: string, duration: number): Promise<void>;
}
export interface SettingsHomePanel {
  update(state: SettingsHomeState): void;
  enter(): Promise<void>;
  suspend(): void;
  back(): boolean;
  dispose(): void;
}

interface SettingsHomeModule {
  openStandaloneSettingsHome(
    root: HTMLElement,
    raw: string,
    call: (op: string, value?: unknown) => unknown,
  ): unknown;
}
export function supportsSettingsHome(module: object | null): module is SettingsHomeModule {
  return (
    !!module &&
    'openStandaloneSettingsHome' in module &&
    typeof module.openStandaloneSettingsHome === 'function' &&
    'StandaloneSettingsHome' in module &&
    typeof module.StandaloneSettingsHome === 'function' &&
    typeof module.StandaloneSettingsHome.prototype?.suspend === 'function'
  );
}
