import { registerControls } from '../settings-controls';
import { defineCustomElement as header } from '@ionic/core/components/ion-header';
import { defineCustomElement as toolbar } from '@ionic/core/components/ion-toolbar';
import { defineCustomElement as title } from '@ionic/core/components/ion-title';
import { defineCustomElement as buttons } from '@ionic/core/components/ion-buttons';
import { defineCustomElement as back } from '@ionic/core/components/ion-back-button';
import { defineCustomElement as content } from '@ionic/core/components/ion-content';
import { defineCustomElement as icon } from 'ionicons/components/ion-icon';
import { addIcons } from 'ionicons';
import { chevronForwardOutline, logOutOutline, syncOutline } from 'ionicons/icons';
import { loadLeptosModule } from '../../../../core/leptos-module';
import {
  REMINDER_SLOTS,
  WORKOUT_REMINDER,
  reminderTimeLabel,
} from '../../../../core/services/notifications/notification-schedule';
import type {
  WorkoutConflictChoices,
  WorkoutSyncConflict,
} from '../../../../core/account/workout-sync-conflict';
import type { ReminderKey, SettingsHomePanel, SettingsHomePort, SettingsHomeState } from './home';
import { supportsSettingsHome } from './home';

interface Handle {
  enter(): Promise<void>;
  suspend(): void;
  update(raw: string): void;
  back(): boolean;
  free(): void;
}
export async function mountSettingsHomePanel(
  root: HTMLElement,
  initial: SettingsHomeState,
  port: SettingsHomePort,
): Promise<SettingsHomePanel> {
  const module = await loadLeptosModule();
  if (!supportsSettingsHome(module)) throw Error('Missing standalone Settings home');
  if (!port.isCurrent()) throw Error('Settings account changed.');
  const owner = initial.account.id,
    generation = initial.generation;
  addIcons({ chevronForwardOutline, logOutOutline, syncOutline });
  [icon, header, toolbar, title, buttons, back, content].forEach((define) => define());
  registerControls();
  const reminders = [
    ...REMINDER_SLOTS.map((s) => ({ key: s.key, title: s.title, label: reminderTimeLabel(s) })),
    {
      key: 'workout',
      title: WORKOUT_REMINDER.title,
      label: reminderTimeLabel(WORKOUT_REMINDER) + ' vào ngày tập trong giáo án đang dùng.',
    },
  ];
  const conflicts = new WeakMap<WorkoutSyncConflict, number>();
  let count = 0,
    disposed = false;
  function snapshot(v: SettingsHomeState): string {
    const c = v.sync.workoutConflict;
    if (c && !conflicts.has(c)) conflicts.set(c, ++count);
    const { id, username, name } = v.account;
    const { generation, profile, today, version, workoutEnabled, configured, groqSupported } = v;
    const { status, reason, lastSync } = v.sync;
    return JSON.stringify({
      generation,
      profile,
      today,
      version,
      workoutEnabled,
      configured,
      groqSupported,
      sync: { status, reason, lastSync, workoutConflict: c },
      account: { id, username, name },
      reminders,
      conflictRef: c ? conflicts.get(c) : 0,
    });
  }
  const frame = document.createElement('app-leptos-settings');
  frame.className = 'ion-page';
  frame.dataset['standaloneSettings'] = 'home';
  root.append(frame);
  const call = (op: string, v?: unknown): unknown => {
    if (op === 'isCurrent') return !disposed && port.isCurrent();
    if (op === 'finishSignOut') return port.finishSignOut();
    if (op === 'refreshAfterSave') return port.refreshAfterSave(v === true ? true : undefined);
    if (disposed || !port.isCurrent()) throw Error('Settings account changed.');
    switch (op) {
      case 'navigate':
        return port.navigate(v as string);
      case 'back':
        return port.back();
      case 'refreshStatus':
        return port.refreshStatus();
      case 'sync':
        return port.sync();
      case 'resolve':
        return port.resolve(v as boolean);
      case 'resolveWorkout':
        return port.resolveWorkout(v as WorkoutConflictChoices);
      case 'listDevices':
        return port.listDevices().then(
          (rows) =>
            rows?.map(({ id, label, current, createdAt }) => ({
              id,
              label,
              current,
              createdAt,
            })) ?? null,
        );
      case 'revokeDevice':
        return port.revokeDevice(v as string);
      case 'permission':
        return port.permission();
      case 'requestPermission':
        return port.requestPermission();
      case 'saveNotification': {
        const { key, enabled } = v as { key: ReminderKey; enabled: boolean };
        return port.saveNotification(key, enabled);
      }
      case 'refreshReminders':
        return port.refreshReminders(v === true ? true : undefined);
      case 'configureGroq':
      case 'removeGroq':
        return (op === 'configureGroq' ? port.configureGroq() : port.removeGroq()).then(
          ({ configured, cancelled }) => ({ configured, cancelled }),
        );
      case 'clearSession':
        return port.clearSession();
      case 'toast': {
        const { message, duration } = v as { message: string; duration: number };
        return port.toast(message, duration);
      }
      default:
        throw Error('Unknown Settings operation.');
    }
  };
  let handle: Handle;
  try {
    handle = module.openStandaloneSettingsHome(frame, snapshot(initial), call) as Handle;
  } catch (e) {
    frame.remove();
    throw e;
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    handle.free();
    frame.remove();
  }
  return {
    enter: () => (disposed ? Promise.resolve() : handle.enter()),
    suspend: () => {
      if (!disposed) handle.suspend();
    },
    update: (state) => {
      if (disposed) return;
      if (state.account.id !== owner || state.generation !== generation || !port.isCurrent()) {
        dispose();
        return;
      }
      handle.update(snapshot(state));
    },
    back: () => !disposed && handle.back(),
    dispose,
  };
}
