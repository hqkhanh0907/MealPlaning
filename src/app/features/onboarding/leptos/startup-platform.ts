import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { CapacitorSQLite, SQLiteDBConnection } from '@capacitor-community/sqlite';
import { environment } from '../../../../environments/environment';
import { accountData, type DataPort } from '../../../core/account/bound-data';
import type { AccountReply } from '../../../core/account/account-auth-port';
import { nativeAccount } from '../../../core/account/native-account';
import type { ProfileCommand } from '../../../core/account/profile-data';
import { nativeProfile as profiles, databaseAuthority } from '../../../core/account/native-profile';
import type { FoodSeedCommand } from '../../../core/account/seed-data';
import { adoptAccountDatabase } from '../../../core/services/database/adopt-document-connection';
import { SCHEMA_VERSION } from '../../../core/services/database/schema';
import { localIsoDate } from '../../../core/utils/local-date';

const seeds = registerPlugin<DataPort<FoodSeedCommand>>('MealPlanSeed');
const dbPrefix = environment.dbName.replace(/\.db$/, '');
interface Action {
  ownerId: string;
  generation: string;
  command: unknown;
}
interface Handle {
  back(canGoBack: boolean): void;
  dayChanged(): void;
  seed(): void;
  status(): void;
}

export function watchOnboarding(h: Handle): () => void {
  let active = true;
  const listener = App.addListener('backButton', ({ canGoBack }) => {
    if (active) h.back(canGoBack);
  }).catch(() => null);
  const seed = window.setTimeout(() => h.seed(), 3000);
  const status = window.setInterval(() => {
    if (!document.hidden) h.status();
  }, 5000);
  let dayTimer: number;
  const tick = (quickChecks: number): void => {
    window.clearTimeout(dayTimer);
    if (document.hidden) return;
    h.dayChanged();
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    dayTimer = window.setTimeout(
      () => tick(Math.max(0, quickChecks - 1)),
      Math.min(midnight.getTime() - now.getTime(), quickChecks ? 1000 : 60000),
    );
  };
  const resume = (): void => tick(5);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', resume);
  resume();
  const color = getComputedStyle(document.documentElement)
    .getPropertyValue('--ion-toolbar-background')
    .trim();
  void StatusBar.setBackgroundColor({ color }).catch(() => undefined);
  void StatusBar.setStyle({ style: Style.Light }).catch(() => undefined);
  return () => {
    active = false;
    void listener.then((l) => l?.remove()).catch(() => undefined);
    window.clearTimeout(dayTimer);
    window.clearTimeout(seed);
    window.clearInterval(status);
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('pageshow', resume);
  };
}

export function onboardingOperation(
  name: string,
  input: unknown,
  identity: () => Promise<AccountReply>,
  mount: () => Promise<HTMLElement>,
): unknown {
  const args = input as Action;
  switch (name) {
    case 'day':
      return localIsoDate();
    case 'online':
      return navigator.onLine;
    case 'hideOnboarding':
      document.querySelector('[data-rust-startup=onboarding]')?.setAttribute('hidden', '');
      return;
    case 'onboardingUrl':
      if (location.pathname !== '/onboarding')
        history.replaceState(history.state, '', '/onboarding');
      return;
    case 'onboardingHost':
      return import('./elements').then(({ defineOnboardingElements }) => {
        defineOnboardingElements();
        return mount();
      });
    case 'exit':
      return App.exitApp();
    case 'adopt': {
      const db = dbPrefix + '_' + args.ownerId;
      const connection = new SQLiteDBConnection(db, false, CapacitorSQLite);
      return (async () => {
        const open = await connection.isDBOpen().catch(() => null);
        if (open?.result) {
          const who = await identity();
          if (
            !('generation' in who) ||
            who.generation !== args.generation ||
            who.identity.id !== args.ownerId
          )
            throw Error('Session changed');
        }
        await adoptAccountDatabase(
          db,
          args.ownerId,
          open?.result ? connection : null,
          SCHEMA_VERSION,
          () => databaseAuthority(args.ownerId),
          args.generation,
        );
      })();
    }
    case 'remember':
      return identity().then((who) => {
        if (
          !('generation' in who) ||
          who.generation !== args.generation ||
          who.identity.id !== args.ownerId
        )
          throw Error('Session changed');
        const { id, name, username } = who.identity;
        localStorage.setItem('mealplan.account.v2', JSON.stringify({ id, username, name }));
        localStorage.removeItem('mealplan.session.v1');
      });
    case 'init': {
      const database = dbPrefix + '_' + args.ownerId;
      return nativeAccount.initializeDatabase({ ownerId: args.ownerId, database }).then((reply) => {
        if (
          reply.ownerId !== args.ownerId ||
          reply.database !== database ||
          reply.version !== SCHEMA_VERSION
        )
          throw Error('Unexpected database initialization result.');
      });
    }
    case 'syncStatus':
      return nativeAccount.status();
    case 'syncNow':
      return nativeAccount.syncNow({ ownerId: args.ownerId });
    case 'seed':
    case 'profile':
      return (async () => {
        const who = await identity();
        if (
          !('generation' in who) ||
          who.generation !== args.generation ||
          who.identity.id !== args.ownerId
        )
          throw Error('Session changed');
        const result =
          name === 'profile'
            ? await accountData(
                () => who.identity,
                args.command as ProfileCommand,
                profiles,
                'profile',
                args.generation,
              )
            : await accountData(
                () => who.identity,
                args.command as FoodSeedCommand,
                seeds,
                'seed',
                args.generation,
              );
        if (!result.native)
          throw Object.assign(Error('Unavailable native data'), {
            code: name + '_native_unavailable',
          });
        return result.value;
      })();
    default:
      throw Error('Unknown onboarding operation.');
  }
}
