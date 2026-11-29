import type { FitnessHistoryPanel } from './history-standalone/panel';
import type { FitnessLibraryPanel } from './library-standalone/panel';
import type { FitnessPlansPanel } from './plans-standalone/panel';
import type { FitnessRoute } from './standalone/types';
import type { TrainingRoute } from './document-route';
import type { FitnessPanel } from './standalone/panel';

export interface TrainingPanel extends Omit<FitnessPanel, 'mount'> {
  mount(host: HTMLElement, route?: TrainingRoute): Promise<void>;
}

interface TrainingSection<T extends FitnessLibraryPanel = FitnessLibraryPanel> {
  open(): Promise<T>;
  panel?: T;
  loading?: Promise<T | undefined>;
}

export function joinTrainingPanels(
  workout: FitnessPanel,
  openHistory: () => Promise<FitnessHistoryPanel>,
  openLibrary: () => Promise<FitnessLibraryPanel>,
  openPlans: () => Promise<FitnessPlansPanel>,
): TrainingPanel {
  const plans: TrainingSection<FitnessPlansPanel> = { open: openPlans };
  const sections: Record<Exclude<TrainingRoute, FitnessRoute>, TrainingSection> = {
    '/training/history': { open: openHistory },
    '/training/exercises': { open: openLibrary },
    '/training/plans': plans,
  };
  let visible:
    | FitnessPanel
    | FitnessLibraryPanel
    | FitnessHistoryPanel
    | FitnessPlansPanel
    | undefined;
  let visit = 0;
  let released = false;

  function leave(action: 'detach' | 'suspend'): void {
    visit++;
    const previous = visible;
    visible = undefined;
    previous?.[action]();
  }

  function load(section: TrainingSection) {
    section.loading ??= section
      .open()
      .then((panel) => {
        if (released) {
          panel.free();
          return undefined;
        }
        section.panel = panel;
        return panel;
      })
      .finally(() => {
        section.loading = undefined;
      });
    return section.loading;
  }

  return {
    async mount(host, route = '/training/today') {
      if (released) return;
      const primary = route === '/training/today' || route === '/training/session';
      const section = primary ? undefined : sections[route];
      const next = section ? section.panel : workout;
      if (next !== visible) leave('detach');
      const ticket = ++visit;
      try {
        if (section) {
          const panel = section.panel ?? (await load(section));
          if (!panel || ticket !== visit) return;
          visible = panel;
          await panel.mount(host);
        } else {
          visible = workout;
          await workout.mount(host, primary ? route : undefined);
        }
      } catch (error) {
        if (ticket === visit) throw error;
      }
    },
    day(date) {
      if (visible && 'day' in visible) visible.day(date);
    },
    refresh: () => visible?.refresh(),
    profile(row) {
      if (visible === workout) workout.profile(row);
      else if (visible && visible === plans.panel) plans.panel.profile(row);
      else visible?.refresh();
    },
    online(value) {
      if (visible === workout) workout.online(value);
      else if (visible && visible === plans.panel) plans.panel.online(value);
    },
    suspend: () => leave('suspend'),
    detach: () => leave('detach'),
    overlay: () => visible?.overlay() ?? false,
    back: () => visible?.back() ?? false,
    free() {
      if (released) return;
      released = true;
      visit++;
      visible = undefined;
      workout.free();
      for (const section of Object.values(sections)) section.panel?.free();
    },
  };
}
