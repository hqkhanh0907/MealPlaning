import { alertController } from '@ionic/core';
import { defineFitnessElements } from './elements';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import { exerciseGuide, exercisePurpose } from '../../../../core/models/exercise-guides';
import { fitnessCatalog } from './catalog-platform';
import { exerciseEquipmentLabel } from '../../../../core/models/exercise-discovery';
import type { Exercise } from '../../../../core/models/fitness.types';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { localIsoDate } from '../../../../core/utils/local-date';
import { workoutKeyboard } from './keyboard';
import { openFitnessData, type FitnessCommand, type FitnessLease } from './data';
import type { FitnessModule, FitnessRoute } from './types';

export interface FitnessPanel {
  mount(host: HTMLElement, route?: FitnessRoute): Promise<void>;
  detach(): void;
  suspend(): void;
  refresh(): void;
  day(date: string): void;
  profile(row: UserProfile): void;
  online(value: boolean): void;
  overlay(): boolean;
  back(): boolean;
  free(): void;
}
export function openFitnessPanel(
  wasm: FitnessModule,
  lease: FitnessLease,
  _profile: UserProfile,
  identity: () => Promise<AccountReply>,
  navigate: (path: string) => Promise<boolean>,
  changed: () => void,
  reset: () => void,
  refreshWorkoutReminders: () => Promise<void>,
): FitnessPanel {
  const data = openFitnessData(lease, undefined, lostLease);
  const catalog = fitnessCatalog(wasm);
  let dialog: HTMLIonAlertElement | undefined;
  const confirm = async (spec: {
    title: string;
    message: string;
    cancel: string;
    accept: string;
  }): Promise<boolean> => {
    const ticket = lifecycle;
    const alert = await alertController.create({
      header: spec.title,
      message: spec.message,
      buttons: [
        { text: spec.cancel, role: 'cancel' },
        { text: spec.accept, role: 'destructive' },
      ],
    });
    if (!active || !lease.isCurrent() || ticket !== lifecycle) {
      alert.remove();
      return false;
    }
    dialog = alert;
    try {
      await alert.present();
      const answer = await alert.onDidDismiss();
      return active && lease.isCurrent() && ticket === lifecycle && answer.role === 'destructive';
    } finally {
      if (dialog === alert) dialog = undefined;
    }
  };
  let active = false,
    mounted: HTMLElement | undefined,
    page: HTMLElement | undefined,
    interval: ReturnType<typeof setInterval> | undefined;
  let lifecycle = 0,
    released = false;
  const keyboard = workoutKeyboard(() => page);
  const requireOwner = (): void => {
    if (!lease.isCurrent()) throw Error('Workout account changed.');
  };
  const effects = (name: string, payload?: unknown): unknown => {
    if (name === 'current') return lease.isCurrent();
    requireOwner();
    switch (name) {
      case 'seed':
        return data.seed();
      case 'refreshWorkoutReminders':
        if (localStorage.getItem('mealplan.workout-reminder.v1:' + lease.ownerId) === '1') {
          void refreshWorkoutReminders().catch(() =>
            console.warn('[Fitness] notification sync failed.'),
          );
        }
        return;
      case 'home':
        return data.command({ op: 'fitnessHome', date: payload as string });
      case 'defaultPlace':
        return data.command({ op: 'fitnessDefaultPlace' });
      case 'lastSets':
        return data.command({ op: 'fitnessLastSets', placeId: payload as string | null });
      case 'command':
        return data.command(payload as FitnessCommand);
      case 'clock': {
        const now = new Date();
        return { millis: now.getTime(), iso: now.toISOString(), date: localIsoDate(now) };
      }
      case 'tapTime':
        return performance.now();
      case 'uuid':
        return crypto.randomUUID();
      case 'purpose':
        return exercisePurpose(payload as Parameters<typeof exercisePurpose>[0]);
      case 'guide':
        return exerciseGuide(payload as string) ?? null;
      case 'equipmentLabel':
        return exerciseEquipmentLabel(payload as string);
      case 'catalogFacts':
        return catalog.facts(payload as Exercise[]);
      case 'catalogOpen':
        return catalog.load(payload as Exercise[]);
      case 'catalogQuery':
        return catalog.query(payload as Parameters<typeof catalog.query>[0]);
      case 'inventory':
        return catalog.inventory(payload as string);
      case 'reveal':
        return keyboard.reveal();
      case 'navigate':
        return navigate(payload as string);
      case 'confirm':
        return confirm(payload as Parameters<typeof confirm>[0]);
      case 'changed':
        return changed();
      case 'read':
        try {
          return localStorage.getItem(payload as string);
        } catch {
          return null;
        }
      case 'write': {
        const v = payload as { key: string; value: string };
        try {
          localStorage.setItem(v.key, v.value);
        } catch {
          return;
        }
        return;
      }
      case 'remove':
        try {
          localStorage.removeItem(payload as string);
        } catch {
          return;
        }
        return;
      default:
        throw Error('Unknown workout effect ' + name);
    }
  };
  const controller = wasm.openStandaloneFitness(lease.ownerId, lease.generation, effects);
  const tick = (): void => {
    if (!active) return;
    if (lease.isCurrent()) controller.timer(Date.now());
    else {
      lostLease();
    }
  };
  const stop = (): void => {
    if (interval !== undefined) {
      clearInterval(interval);
      interval = undefined;
    }
    document.removeEventListener('visibilitychange', tick);
    keyboard.stop();
    if (dialog) {
      void dialog.dismiss(undefined, 'cancel');
      dialog = undefined;
    }
  };
  const refresh = (date = localIsoDate()): void => {
    if (active) {
      if (!lease.isCurrent()) {
        lostLease();
        return;
      }
      void controller.refresh(date).catch(() => undefined);
    }
  };
  function clearView(): void {
    lifecycle++;
    active = false;
    stop();
    if (!released) controller.detach();
    page?.remove();
    page = mounted = undefined;
  }
  function lostLease(): void {
    if (released) return;
    clearView();
    reset();
  }
  return {
    async mount(host: HTMLElement, route: FitnessRoute = '/training/today') {
      if (released) return;
      const ticket = ++lifecycle;
      const account = await identity();
      if (released || ticket !== lifecycle) return;
      if (
        !lease.isCurrent() ||
        !('generation' in account) ||
        account.identity.id !== lease.ownerId ||
        account.generation !== lease.generation
      ) {
        lostLease();
        return;
      }
      defineFitnessElements();
      if (host !== mounted || !page) {
        controller.detach();
        page?.remove();
        mounted = host;
        page = document.createElement('div');
        page.className = 'ion-page';
        page.dataset['rustStartup'] = 'fitness';
        host.append(page);
        controller.attach(page);
      }
      active = true;
      page.dataset['fitnessRoute'] = route;
      stop();
      interval = setInterval(tick, 1000);
      document.addEventListener('visibilitychange', tick);
      keyboard.listen();
      const date = localIsoDate();
      try {
        await controller.enter(route, date);
      } catch (error) {
        if (released || !active || ticket !== lifecycle || !lease.isCurrent()) return;
        const message =
          typeof error === 'object' && error !== null && 'message' in error ? error.message : error;
        if (typeof message !== 'string' || !message) throw error;
        const state = JSON.parse(controller.snapshot()) as { route: string; error: string };
        if (state.route !== route || state.error !== message) throw error;
      }
    },
    suspend() {
      clearView();
    },
    detach() {
      clearView();
    },
    refresh,
    day(date: string) {
      refresh(date);
    },
    profile(_p: UserProfile) {
      refresh();
    },
    online: () => undefined,
    overlay: () => active && (dialog !== undefined || controller.overlay()),
    back() {
      if (!active) return false;
      if (dialog) {
        void dialog.dismiss(undefined, 'cancel');
        return true;
      }
      return controller.back();
    },
    free() {
      if (released) return;
      clearView();
      released = true;
      controller.free();
      catalog.free();
    },
  };
}
