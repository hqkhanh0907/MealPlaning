import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import { environment } from '../../../environments/environment';
import type { AccountAuthPort, AccountReply } from '../account/account-auth-port';
import { accountData, type DataPort } from '../account/bound-data';
import { nativeAccount, type NativeSyncState } from '../account/native-account';
import { nativeProfile as profiles, databaseAuthority } from '../account/native-profile';
import type { FoodSeedCommand } from '../account/seed-data';
import { loadLeptosModule } from '../leptos-module';
import type { UserProfile } from '../models/user-profile.model';
import {
  adoptAccountDatabase,
  recordPreparedAccountDatabase,
} from '../services/database/adopt-document-connection';
import { SCHEMA_VERSION } from '../services/database/schema';
import type { ReminderPlan, ReminderPolicy } from '../services/notifications/local-notifications';
import type { SignedInHost } from './document-runtime';
import type { SignedInActor } from './native-runtime';
import { seedOnDevice, seedFromLocalAssets } from './native-catalog';

interface BoundDatabase {
  cleanAi(): Promise<void>;
  workoutDays(): Promise<ReminderPolicy['days']>;
}
export interface NativeSignedInPlatform {
  identity(): Promise<AccountReply>;
  authority(ownerId: string): ReturnType<typeof databaseAuthority>;
  database(actor: SignedInActor, check: () => Promise<void>): Promise<BoundDatabase>;
  profile(actor: SignedInActor, date: string): Promise<UserProfile | null>;
  status(): Promise<NativeSyncState>;
  seed(actor: SignedInActor, check: () => Promise<void>): Promise<void>;
  reminders(
    owner: string,
    profile: UserProfile,
    db: BoundDatabase,
    check: () => Promise<boolean>,
  ): Promise<void>;
  onPhoto(next: () => void): Promise<{ remove(): Promise<void> }>;
  network(next: (connected: boolean) => void): SignedInHost['network'];
  splash(): void;
  statusBar(): void;
}

const auth = registerPlugin<Pick<AccountAuthPort, 'identity'>>('MealPlanAccount');

const seeds = registerPlugin<DataPort<FoodSeedCommand>>('MealPlanSeed');

async function bound<T, C>(
  actor: SignedInActor,
  command: C,
  port: DataPort<C>,
  scope: 'profile' | 'seed',
): Promise<T> {
  const identity = await auth.identity();
  if (
    !('generation' in identity) ||
    identity.identity.id !== actor.ownerId ||
    identity.generation !== actor.generation
  )
    throw Error('Signed-in account changed.');
  const result = await accountData<T, C>(
    () => identity.identity,
    command,
    port,
    scope,
    actor.generation,
  );
  if (!result.native)
    throw Object.assign(Error('Native ' + scope + ' unavailable.'), {
      code: scope + '_native_unavailable',
    });
  return result.value;
}

const trainingDays = `SELECT d.day_of_week AS weekday,d.is_rest_day AS rest,count(e.id) AS exercises
  FROM training_plan_day d
  LEFT JOIN planned_exercise pe ON pe.training_plan_day_id=d.id
  LEFT JOIN exercise e ON e.id=pe.exercise_id
  WHERE d.training_plan_id=(SELECT id FROM training_plan WHERE is_active=1 GROUP BY id LIMIT 1)
  GROUP BY d.id ORDER BY d.sort_order`;

async function database(actor: SignedInActor, check: () => Promise<void>): Promise<BoundDatabase> {
  await check();
  const name = environment.dbName.replace(/\.db$/, '') + '_' + actor.ownerId;
  const existing = new SQLiteDBConnection(name, false, CapacitorSQLite);
  const state = await existing.isDBOpen().catch(() => null);
  await check();
  const reused = await adoptAccountDatabase(
    name,
    actor.ownerId,
    state?.result ? existing : null,
    SCHEMA_VERSION,
    () => databaseAuthority(actor.ownerId),
    actor.generation,
  );
  if (!reused && !actor.preparedByOnboarding) {
    await check();
    const r = await nativeAccount.initializeDatabase({ ownerId: actor.ownerId, database: name });
    if (r.ownerId !== actor.ownerId || r.database !== name || r.version !== SCHEMA_VERSION)
      throw Error('Unexpected database initialization result.');
  }
  await check();
  const connection = state
    ? existing
    : await new SQLiteConnection(CapacitorSQLite).createConnection(
        name,
        false,
        'no-encryption',
        SCHEMA_VERSION,
        false,
      );
  await check();
  if (!state?.result) await connection.open();
  await check();
  await connection.execute('PRAGMA foreign_keys = ON;', false);
  await check();
  if (!reused)
    await recordPreparedAccountDatabase(
      name,
      actor.ownerId,
      actor.generation,
      SCHEMA_VERSION,
      connection,
    );
  return {
    cleanAi: async () => {
      await check();
      await connection.run(
        "DELETE FROM ai_chat_log WHERE created_at < datetime('now', '-' || ? || ' days')",
        [30],
        true,
      );
    },
    workoutDays: async () => {
      await check();
      return ((await connection.query(trainingDays)).values as ReminderPolicy['days']) ?? [];
    },
  };
}

function network(next: (connected: boolean) => void): SignedInHost['network'] {
  let generation = 0,
    registering: Promise<void> | undefined,
    listener: { remove(): Promise<void> } | undefined;
  return {
    start: () => {
      if (registering) return registering;
      const ticket = ++generation;
      const onStatus = (status: { connected: boolean }): void => {
        if (ticket === generation) next(status.connected);
      };
      registering = (async () => {
        try {
          const status = await Network.getStatus();
          if (ticket !== generation) return;
          onStatus(status);
          const handle = await Network.addListener('networkStatusChange', onStatus);
          if (ticket === generation) listener = handle;
          else await handle.remove();
        } catch {
          if (ticket === generation) next(true);
        }
      })();
      return registering;
    },
    stop: async () => {
      generation++;
      const old = listener,
        pending = registering;
      listener = undefined;
      registering = undefined;
      await Promise.all([old?.remove(), pending]);
    },
  };
}

export const nativeSignedInPlatform: NativeSignedInPlatform = {
  identity: () => auth.identity(),
  authority: databaseAuthority,
  database,
  profile: (actor, today) => bound(actor, { op: 'refreshTargets', today }, profiles, 'profile'),
  status: () => nativeAccount.status(),
  network,
  seed: async (actor, check) => {
    const who = await auth.identity();
    if (
      !('generation' in who) ||
      who.identity.id !== actor.ownerId ||
      who.generation !== actor.generation
    )
      throw Error('Signed-in account changed.');
    await seedOnDevice(who.identity, who.generation, seeds, check, async () => {
      const { documentAccountDatabase } =
        await import('../services/database/document-account-database');
      await check();
      const name = environment.dbName.replace(/\.db$/, '') + '_' + actor.ownerId;
      const db = documentAccountDatabase(name, actor.ownerId, actor.generation);
      await db.initialize();
      await seedFromLocalAssets(db, check);
    });
  },
  reminders: async (owner, profile, db, check) => {
    const granted = (await LocalNotifications.checkPermissions()).display === 'granted';
    if (!(await check())) return;
    const workoutEnabled =
      granted && localStorage.getItem('mealplan.workout-reminder.v1:' + owner) === '1';
    const days = workoutEnabled ? await db.workoutDays() : [];
    const { notif_morning, notif_lunch, notif_evening, notif_weekly } = profile;
    const input: ReminderPolicy = {
      granted,
      workoutEnabled,
      days,
      profile: { notif_morning, notif_lunch, notif_evening, notif_weekly },
    };
    const wasm = await loadLeptosModule();
    if (!('reminderPlan' in wasm) || typeof wasm.reminderPlan !== 'function')
      throw Error('Missing native reminder policy.');
    const plan = JSON.parse(wasm.reminderPlan(JSON.stringify(input))) as ReminderPlan;
    if (!(await check())) return;
    await LocalNotifications.cancel({ notifications: plan.cancelIds.map((id) => ({ id })) });
    if (plan.notifications.length && (await check()))
      await LocalNotifications.schedule({ notifications: plan.notifications });
  },
  onPhoto: (next) =>
    App.addListener('appRestoredResult', (event) => {
      if (event.pluginId === 'MealPlanPhoto' && event.methodName === 'capture') next();
    }),
  splash: () => void SplashScreen.hide(),
  statusBar: () => {
    const color = getComputedStyle(document.documentElement)
      .getPropertyValue('--ion-toolbar-background')
      .trim();
    void StatusBar.setBackgroundColor({ color });
    void StatusBar.setStyle({ style: Style.Light });
  },
};
