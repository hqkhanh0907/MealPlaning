import { LocalNotifications, type ScheduleOptions } from '@capacitor/local-notifications';
import { loadLeptosModule } from '../../leptos-module';
import type { UserProfile } from '../../models/user-profile.model';

export interface ReminderPolicy {
  profile: Pick<
    UserProfile,
    'notif_morning' | 'notif_lunch' | 'notif_evening' | 'notif_weekly'
  > | null;
  granted: boolean;
  workoutEnabled: boolean;
  days: readonly { weekday: number; rest: number; exercises: number }[];
}

export interface ReminderPlan extends ScheduleOptions {
  cancelIds: readonly number[];
}

export async function nativeReminderPlan(input: ReminderPolicy): Promise<ReminderPlan> {
  const wasm = await loadLeptosModule();
  if (!('reminderPlan' in wasm) || typeof wasm.reminderPlan !== 'function')
    throw Error('Missing native reminder policy.');
  return JSON.parse(wasm.reminderPlan(JSON.stringify(input))) as ReminderPlan;
}

export const capLocalNotifications = {
  cancel: (options: Parameters<typeof LocalNotifications.cancel>[0]) =>
    LocalNotifications.cancel(options),
  schedule: (options: ScheduleOptions) => LocalNotifications.schedule(options),
  requestPermissions: () => LocalNotifications.requestPermissions(),
  checkPermissions: () => LocalNotifications.checkPermissions(),
};

let pending = Promise.resolve();

export function reconcileReminderPlan(
  prepare: () => ReminderPlan | null | Promise<ReminderPlan | null>,
  isCurrent: () => boolean | Promise<boolean>,
): Promise<void> {
  const update = pending.then(async () => {
    const selected = prepare();
    const plan = selected && 'then' in selected ? await selected : selected;
    if (!plan) return;
    const before = isCurrent();
    if (!(typeof before === 'boolean' ? before : await before)) return;
    await capLocalNotifications.cancel({ notifications: plan.cancelIds.map((id) => ({ id })) });
    if (!plan.notifications.length) return;
    const after = isCurrent();
    if (typeof after === 'boolean' ? after : await after)
      await capLocalNotifications.schedule({ notifications: plan.notifications });
  });
  pending = update.catch(() => undefined);
  return update;
}
