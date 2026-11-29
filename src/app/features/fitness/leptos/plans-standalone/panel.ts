import { Network } from '@capacitor/network';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import { accountData } from '../../../../core/account/bound-data';
import { nativeProfile } from '../../../../core/account/native-profile';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import type { Exercise, TrainingPlanExerciseDraft } from '../../../../core/models/fitness.types';
import { exercisePurpose } from '../../../../core/models/exercise-guides';
import { inventoryChoices } from '../../../../core/models/exercise-discovery';
import { dashboardGroqStatus } from '../../../../core/services/ai/dashboard-groq';
import type { FitnessAiInput } from '../../../../core/services/ai/fitness-ai';
import { localIsoDate } from '../../../../core/utils/local-date';
import { openFitnessData, type FitnessCommand, type FitnessLease } from '../standalone/data';
import { defineFitnessElements } from '../standalone/elements';
import { openPlanOverlays } from './overlays';
import { requestFitnessPlan } from './ai';
import type { PlansModule } from './types';

export interface FitnessPlansPanel {
  mount(host: HTMLElement): Promise<void>;
  refresh(): void;
  day(date: string): void;
  profile(profile: UserProfile): void;
  online(connected: boolean): void;
  suspend(): void;
  detach(): void;
  back(): boolean;
  overlay(): boolean;
  free(): void;
}
export function openFitnessPlansPanel(
  wasm: PlansModule,
  lease: FitnessLease,
  identity: () => Promise<AccountReply>,
  navigate: (path: string) => Promise<boolean>,
  changed: () => void,
  reset: () => void,
  refreshWorkoutReminders: () => Promise<void>,
): FitnessPlansPanel {
  let disposed = false,
    version = 0,
    active = false,
    page: HTMLElement | undefined;
  let date = localIsoDate(),
    onlineOverride: boolean | undefined,
    cachedProfile: UserProfile | null = null;
  const owner = { id: lease.ownerId };
  const current = (): boolean => !disposed && lease.isCurrent();
  const requireCurrent = (): void => {
    if (!current()) throw Error('Workout account changed.');
  };
  const data = openFitnessData(lease, undefined, lost);
  const profile = async (): Promise<UserProfile | null> => {
    const result = await accountData<UserProfile | null, { op: 'get' }>(
      () => (current() ? owner : null),
      { op: 'get' },
      nativeProfile,
      'profile',
      lease.generation,
    );
    requireCurrent();
    if (!result.native) throw Error('Native profile unavailable.');
    return (cachedProfile = result.value);
  };
  const environment = async (): Promise<object> => {
    const connected =
      onlineOverride ??
      (await Network.getStatus().catch(() => ({ connected: navigator.onLine }))).connected;
    requireCurrent();
    const configured = connected && (await dashboardGroqStatus(lease.ownerId));
    requireCurrent();
    return { online: connected, configured, profile: cachedProfile ?? (await profile()) };
  };
  const session = wasm.openStandaloneFitnessPlans(
    lease.ownerId,
    lease.generation,
    (key, payload) => {
      if (key === 'current') return current();
      requireCurrent();
      switch (key) {
        case 'command':
          return data.command(payload as FitnessCommand);
        case 'seed':
          return data.seed();
        case 'purpose':
          return exercisePurpose(payload as Parameters<typeof exercisePurpose>[0]);
        case 'clock': {
          const now = new Date();
          return { date: localIsoDate(now), iso: now.toISOString() };
        }
        case 'uuid':
          return crypto.randomUUID();
        case 'environment':
          return environment();
        case 'profileRead':
          return profile();
        case 'finderInputs':
          return Promise.all([
            profile(),
            data.command({ op: 'fitnessPlaces' }),
            data.command({ op: 'fitnessDefaultPlace' }),
          ]).then(([p, places, placeId]) => {
            requireCurrent();
            return { profile: p, places, placeId, gear: inventoryChoices };
          });
        case 'finderSavePlace':
          return data
            .command({
              op: 'saveFitnessPlace',
              place: payload as Extract<FitnessCommand, { op: 'saveFitnessPlace' }>['place'],
            })
            .then(() => {
              requireCurrent();
              return data.command({ op: 'fitnessPlaces' });
            });
        case 'finderDefaultPlace':
          return data.command({ op: 'setFitnessDefaultPlace', id: payload as string });
        case 'finderPreviewComposed': {
          const { draft, placeId } = payload as {
            draft: TrainingPlanExerciseDraft[];
            placeId: string | null;
          };
          return data.command({ op: 'previewMovements', sources: draft, placeId }).then((reply) => {
            requireCurrent();
            return { ...(reply as object), draft };
          });
        }
        case 'requestAi':
          return requestFitnessPlan(wasm, lease, payload as FitnessAiInput);
        case 'reminders':
          if (localStorage.getItem('mealplan.workout-reminder.v1:' + owner.id) === '1')
            void refreshWorkoutReminders().catch(() =>
              console.warn('[Fitness] notification sync failed.'),
            );
          return;
        case 'navigate':
          return navigate(payload as string);
        case 'changed':
          return changed();
        case 'showEditor':
          return overlays?.editor(payload);
        case 'showPicker':
          return overlays?.picker(payload as Exercise[]);
        case 'showGuide': {
          const { id, name } = payload as { id: string; name: string };
          return overlays?.guide(id, name);
        }
        case 'closeEditor':
          return overlays?.closeEditor();
        case 'closePicker':
          return overlays?.closePicker();
        case 'closeGuide':
          return overlays?.closeGuide();
        default:
          throw Error('Unknown training plan effect ' + key);
      }
    },
  );
  const overlays = openPlanOverlays(wasm, lease, data, (name, id) => session.action(name, id));
  function lost(): void {
    if (disposed) return;
    const stillOwns = lease.isCurrent();
    detach();
    if (stillOwns) reset();
  }
  function detach(): void {
    version++;
    active = false;
    if (disposed) return;
    session.detach();
    overlays.closeGuide();
    overlays.closePicker();
    overlays.closeEditor();
    page?.remove();
    page = undefined;
  }
  function refresh(): void {
    if (!active) return;
    if (!current()) {
      lost();
      return;
    }
    void session.refresh(date).catch(() => {
      if (!current()) lost();
    });
  }
  return {
    async mount(host) {
      if (disposed) return;
      const ticket = ++version;
      try {
        const account = await identity();
        if (ticket !== version || disposed) return;
        if (
          !current() ||
          !('generation' in account) ||
          account.identity.id !== lease.ownerId ||
          account.generation !== lease.generation
        ) {
          lost();
          return;
        }
        defineFitnessElements();
        if (!page || page.parentElement !== host) {
          session.detach();
          page?.remove();
          page = document.createElement('div');
          page.className = 'ion-page';
          page.dataset['rustStartup'] = 'fitness-plans';
          page.toggleAttribute(
            'data-plans-host-navigation',
            host.hasAttribute('data-plans-host-navigation'),
          );
          host.append(page);
          session.attach(page);
        }
        active = true;
        date = localIsoDate();
        await session.enter(date);
      } catch (e) {
        if (disposed || ticket !== version) return;
        if (!current()) {
          detach();
          return;
        }
        throw e;
      }
    },
    day(value) {
      date = value;
      refresh();
    },
    profile(row) {
      cachedProfile = row;
      refresh();
    },
    online(value) {
      onlineOverride = value;
      if (active) void session.action('environment').catch(() => undefined);
    },
    refresh,
    suspend: detach,
    detach,
    back: () => active && (overlays.back() || session.back()),
    overlay: () => active && (overlays.overlay() || session.overlay()),
    free() {
      if (disposed) return;
      detach();
      disposed = true;
      overlays.free();
      session.free();
    },
  };
}
