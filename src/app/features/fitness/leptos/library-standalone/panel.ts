import { modalController } from '@ionic/core';
import { addIcons } from 'ionicons';
import { chevronForwardOutline } from 'ionicons/icons';
import type { DataPort } from '../../../../core/account/bound-data';
import type { AccountReply } from '../../../../core/account/account-auth-port';
import { exerciseGuide } from '../../../../core/models/exercise-guides';
import type { Exercise } from '../../../../core/models/fitness.types';
import { fitnessCatalog } from '../standalone/catalog-platform';
import { openFitnessData, type FitnessCommand, type FitnessLease } from '../standalone/data';
import { defineFitnessElements } from '../standalone/elements';
import type { FitnessLibraryModule, LibraryRegion, LibrarySnapshot } from './types';

export interface FitnessLibraryPanel {
  mount(host: HTMLElement): Promise<void>;
  refresh(): void;
  suspend(): void;
  detach(): void;
  back(): boolean;
  overlay(): boolean;
  free(): void;
}
type Place = Extract<FitnessCommand, { op: 'saveFitnessPlace' }>['place'];

export function openFitnessLibraryPanel(
  wasm: FitnessLibraryModule,
  lease: FitnessLease,
  identity: () => Promise<AccountReply>,
  navigate: (path: string) => Promise<boolean>,
  changed: () => void,
  reset: () => void,
  refreshWorkoutReminders?: () => Promise<void>,
  port?: DataPort<FitnessCommand>,
): FitnessLibraryPanel {
  let version = 0;
  let disposed = false;
  let page: HTMLElement | undefined;
  let frame: LibraryRegion | undefined;
  let results: LibraryRegion | undefined;
  let guide: { view: LibraryRegion; element?: HTMLIonModalElement } | undefined;
  const data = openFitnessData(lease, port, lost);
  const catalog = fitnessCatalog(wasm);
  const current = (): boolean => !disposed && lease.isCurrent();
  const session = wasm.openStandaloneFitnessLibrary(lease.ownerId, lease.generation, effect);

  function dispatch({ type, value }: { type: string; value: string }): void {
    if (page && current())
      void session.action(type, value).catch(() => {
        if (!current()) lost();
      });
  }
  function dismiss(): void {
    const previous = guide;
    guide = undefined;
    if (!previous) return;
    previous.view.free();
    if (previous.element) {
      const element = previous.element;
      void element.dismiss().finally(() => element.remove());
    }
  }
  async function present(payload: unknown): Promise<void> {
    const content = document.createElement('div');
    content.className = 'ion-page';
    const pending: NonNullable<typeof guide> = {
      view: wasm.mountFitnessLibraryGuide(content, JSON.stringify(payload), dispatch),
    };
    guide = pending;
    try {
      const modal = await modalController.create({
        component: content,
        htmlAttributes: { 'aria-label': 'Cách thực hiện', 'data-rust-fitness-overlay': 'guide' },
      });
      if (guide !== pending || !page || !current()) {
        modal.remove();
        return;
      }
      pending.element = modal;
      void modal.onDidDismiss().then(() => {
        if (guide !== pending) return;
        guide = undefined;
        pending.view.free();
        dispatch({ type: 'guideDismissed', value: '' });
      });
      await modal.present();
    } catch (error) {
      if (guide === pending) dismiss();
      throw error;
    }
  }
  function effect(op: string, value?: unknown): unknown {
    if (op === 'current') return current();
    if (!current()) throw Error('Workout account changed.');
    switch (op) {
      case 'seed':
        return data.seed();
      case 'seedReady':
        if (localStorage.getItem('mealplan.workout-reminder.v1:' + lease.ownerId) === '1') {
          void refreshWorkoutReminders?.().catch(() =>
            console.warn('[Fitness] notification sync failed.'),
          );
        }
        return;
      case 'exercises':
        return data.command({ op: 'fitnessLibraryExercises' });
      case 'places':
        return data.command({ op: 'fitnessPlaces' });
      case 'savePlace':
        return data.command({ op: 'saveFitnessPlace', place: value as Place });
      case 'configureIndex':
        return catalog.load(value as Exercise[]);
      case 'searchIndex':
        return catalog.query(value as Parameters<typeof catalog.query>[0]);
      case 'inventory':
        return catalog.inventory(value as string);
      case 'guide':
        return exerciseGuide(value as string) ?? null;
      case 'presentGuide':
        return present(value);
      case 'dismissGuide':
        return dismiss();
      case 'changed':
        return changed();
      case 'navigate':
        return navigate(value as string);
      case 'render':
        frame?.update(JSON.stringify(value));
        results?.update(JSON.stringify((value as LibrarySnapshot).results));
        return;
      case 'focus': {
        const ticket = version;
        requestAnimationFrame(() => {
          if (ticket !== version || !current() || !page) return;
          if (value !== '#eps-search-input') void page.querySelector('ion-content')?.scrollToTop(0);
          page.querySelector<HTMLElement>(value as string)?.focus({ preventScroll: true });
        });
        return;
      }
      default:
        throw Error('Unknown exercise library operation.');
    }
  }
  function detach(): void {
    version++;
    if (!disposed) session.detach();
    dismiss();
    results?.free();
    frame?.free();
    results = frame = undefined;
    page?.remove();
    page = undefined;
  }
  function lost(): void {
    if (disposed) return;
    const ownsDocument = lease.isCurrent();
    detach();
    if (ownsDocument) reset();
  }
  return {
    async mount(host) {
      if (disposed) return;
      const ticket = ++version;
      let auth: AccountReply;
      try {
        auth = await identity();
      } catch (error) {
        if (disposed || ticket !== version || !current()) return;
        throw error;
      }
      if (disposed || ticket !== version) return;
      if (
        !current() ||
        !('generation' in auth) ||
        auth.identity.id !== lease.ownerId ||
        auth.generation !== lease.generation
      ) {
        lost();
        return;
      }
      if (!page || page.parentElement !== host) {
        detach();
        defineFitnessElements();
        addIcons({ chevronForwardOutline });
        page = document.createElement('div');
        page.className = 'ion-page';
        page.dataset['rustStartup'] = 'fitness-library';
        page.toggleAttribute(
          'data-library-host-navigation',
          host.hasAttribute('data-library-host-navigation'),
        );
        host.append(page);
        const state = session.snapshot();
        try {
          frame = wasm.mountFitnessLibraryFrame(page, state, dispatch);
          const target = page.querySelector<HTMLElement>('[data-library-results]');
          if (!target) throw Error('Missing exercise library results.');
          results = wasm.mountFitness(
            target,
            'exercises',
            JSON.stringify((JSON.parse(state) as LibrarySnapshot).results),
            dispatch,
          );
        } catch (error) {
          detach();
          throw error;
        }
      }
      const entering = version;
      try {
        await session.enter();
      } catch (error) {
        if (entering !== version || !current()) return;
        throw error;
      }
    },
    refresh() {
      if (!page) return;
      if (!current()) return lost();
      void session.refresh().catch(() => {
        if (!current()) lost();
      });
    },
    suspend: detach,
    detach,
    back: () => !!page && current() && session.back(),
    overlay: () => !!page && current() && session.overlay(),
    free() {
      if (disposed) return;
      detach();
      disposed = true;
      session.free();
      catalog.free();
    },
  };
}
