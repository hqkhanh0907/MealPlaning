import { defineCustomElement as spinner } from '@ionic/core/components/ion-spinner';
import { defineFitnessElements } from '../standalone/elements';
import { openFitnessData, type FitnessCommand, type FitnessLease } from '../standalone/data';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import { localIsoDate } from '../../../../core/utils/local-date';
import { exerciseUnitNote } from '../../../../core/models/exercise-guides';
import { exerciseGuideText } from '../../../../core/models/exercise-guide-texts';
import { catalogEntry, catalogReviewedFacts } from '../../../../core/models/exercise-catalog';
import { exerciseEquipmentLabel } from '../../../../core/models/exercise-discovery';
import type { FitnessHistoryModule } from './types';

export interface FitnessHistoryPanel {
  mount(host: HTMLElement): Promise<void>;
  day(date: string): void;
  refresh(): void;
  suspend(): void;
  detach(): void;
  back(): boolean;
  overlay(): boolean;
  free(): void;
}

export function openFitnessHistoryPanel(
  wasm: FitnessHistoryModule,
  lease: FitnessLease,
  identity: () => Promise<AccountReply>,
  navigate: (route: string) => Promise<boolean>,
  changed: () => void,
  reset: () => void,
): FitnessHistoryPanel {
  let version = 0;
  let disposed = false;
  let active = false;
  let page: HTMLElement | undefined;
  let parent: HTMLElement | undefined;
  let today = localIsoDate();
  const data = openFitnessData(lease, undefined, lost);
  const current = (): boolean => !disposed && lease.isCurrent();
  const session = wasm.openStandaloneFitnessHistory(
    lease.ownerId,
    lease.generation,
    (name, payload) => {
      if (name === 'current') return current();
      if (!current()) throw Error('Workout account changed.');
      switch (name) {
        case 'command':
          return data.command(payload as FitnessCommand);
        case 'unit':
          return exerciseUnitNote(payload as string);
        case 'facts': {
          const id = payload as string,
            entry = catalogEntry(id);
          const required = entry ? catalogReviewedFacts(entry).required : null;
          return {
            name: exerciseGuideText(id)?.nameVi || entry?.name || id,
            required,
            gearLabels: Object.fromEntries(
              (required ?? []).map((key) => [key, exerciseEquipmentLabel(key)]),
            ),
          };
        }
        case 'clock': {
          const now = new Date();
          return { date: localIsoDate(now), iso: now.toISOString() };
        }
        case 'navigate':
          return navigate(payload as string);
        case 'changed':
          return changed();
        default:
          throw Error('Unknown workout history effect.');
      }
    },
  );
  function detach(): void {
    version++;
    active = false;
    if (!disposed) session.detach();
    page?.remove();
    page = parent = undefined;
  }
  function lost(): void {
    if (!disposed) {
      const ownsDocument = lease.isCurrent();
      detach();
      if (ownsDocument) reset();
    }
  }
  function refresh(): void {
    if (!active) return;
    if (!current()) {
      lost();
      return;
    }
    void session.refresh(today).catch(() => undefined);
  }
  return {
    async mount(host) {
      if (disposed) return;
      const ticket = ++version;
      try {
        const reply = await identity();
        if (disposed || ticket !== version) return;
        if (
          !current() ||
          !('generation' in reply) ||
          reply.identity.id !== lease.ownerId ||
          reply.generation !== lease.generation
        ) {
          lost();
          return;
        }
        defineFitnessElements();
        spinner();
        if (parent !== host || !page) {
          session.detach();
          page?.remove();
          page = document.createElement('div');
          page.className = 'ion-page';
          page.dataset['rustStartup'] = 'fitness-history';
          if (host.hasAttribute('data-history-host-navigation'))
            page.setAttribute('data-history-host-navigation', '');
          parent = host;
          host.append(page);
          session.attach(page);
        }
        active = true;
        today = localIsoDate();
        await session.enter(today);
      } catch (error) {
        if (disposed || ticket !== version) return;
        if (!current()) {
          detach();
          return;
        }
        throw error;
      }
    },
    day(date) {
      today = date;
      refresh();
    },
    refresh,
    suspend: detach,
    detach,
    back: () => active && session.back(),
    overlay: () => active && session.overlay(),
    free() {
      if (disposed) return;
      detach();
      disposed = true;
      session.free();
    },
  };
}
