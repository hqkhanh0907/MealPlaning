import { inject, Injectable, InjectionToken } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import {
  capLocalNotifications,
  reconcileReminderPlan,
  type ReminderPlan,
  type ReminderPolicy,
} from './reminder-executor';
export { capLocalNotifications, type ReminderPlan, type ReminderPolicy } from './reminder-executor';
import { loadLeptosModule } from '../../leptos-module';
import { REMINDER_SLOTS, WORKOUT_REMINDER } from './notification-schedule';
import { notificationFlags, type SlotFlags } from './notification-preferences';
export type { SlotFlags, SlotKey } from './notification-preferences';

const WORKOUT_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WORKOUT_REMINDER_START_ID = 151;
const MANAGED_IDS = [
  ...REMINDER_SLOTS.map(({ id }) => id),
  ...WORKOUT_DAYS.map((day) => WORKOUT_REMINDER_START_ID + day),
];

type Planner = (input: ReminderPolicy) => ReminderPlan | Promise<ReminderPlan>;
type Current = () => boolean | Promise<boolean>;

export function webReminderPlan(input: ReminderPolicy): ReminderPlan {
  const flags = notificationFlags(input.profile, input.granted);
  const weekdays =
    input.granted && input.profile && input.workoutEnabled
      ? input.days.filter((day) => !day.rest && day.exercises > 0).map((day) => day.weekday)
      : [];
  const workouts = WORKOUT_DAYS.filter((day) => weekdays.includes(day)).map((day) => ({
    ...WORKOUT_REMINDER,
    id: WORKOUT_REMINDER_START_ID + day,
    body: 'Mở ứng dụng để xem lịch hôm nay.',
    weekday: day + 1,
  }));
  const enabled = [...REMINDER_SLOTS.filter((slot) => flags[slot.key]), ...workouts];
  return {
    cancelIds: MANAGED_IDS,
    notifications: enabled.map(({ id, title, body, hour, minute, weekday }) => ({
      id,
      title,
      body,
      schedule: {
        on: { hour, minute, ...(weekday !== undefined ? { weekday } : {}) },
        repeats: true,
      },
    })),
  };
}

export async function androidReminderPlan(input: ReminderPolicy): Promise<ReminderPlan> {
  const module = await loadLeptosModule().catch(() => null);
  if (!module || !('reminderPlan' in module) || typeof module.reminderPlan !== 'function')
    return webReminderPlan(input);
  return JSON.parse(module.reminderPlan(JSON.stringify(input))) as ReminderPlan;
}

export const REMINDER_PLANNER = new InjectionToken<Planner>('Reminder planner', {
  providedIn: 'root',
  factory: () => (Capacitor.getPlatform() === 'android' ? androidReminderPlan : webReminderPlan),
});

@Injectable({ providedIn: 'root' })
export class LocalNotifications {
  private readonly plan = inject(REMINDER_PLANNER);

  async hasPermission(): Promise<boolean> {
    return (await capLocalNotifications.checkPermissions()).display === 'granted';
  }

  /** Request OS-level notification permission. Returns true if granted. */
  async requestPermission(): Promise<boolean> {
    const r = await capLocalNotifications.requestPermissions();
    return r.display === 'granted';
  }

  sync(
    flags: SlotFlags,
    workoutWeekdays: readonly number[] = [],
    isCurrent: Current = () => true,
  ): Promise<void> {
    return this.reconcile(
      {
        profile: {
          notif_morning: Number(flags.morning),
          notif_lunch: Number(flags.lunch),
          notif_evening: Number(flags.evening),
          notif_weekly: Number(flags.weekly),
        },
        granted: true,
        workoutEnabled: true,
        days: workoutWeekdays.map((weekday) => ({ weekday, rest: 0, exercises: 1 })),
      },
      isCurrent,
    );
  }

  reconcile(input: ReminderPolicy, isCurrent: Current = () => true): Promise<void> {
    return reconcileReminderPlan(() => {
      const current = isCurrent();
      if (typeof current === 'boolean') return current ? this.plan(input) : null;
      return current.then((valid) => (valid ? this.plan(input) : null));
    }, isCurrent);
  }
}
