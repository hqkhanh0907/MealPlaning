import type { FitnessHistoryPanel } from './history-standalone/panel';
import type { TrainingRoute } from './document-route';
import type { FitnessPanel } from './standalone/panel';

export interface TrainingPanel extends Omit<FitnessPanel, 'mount'> {
  mount(host: HTMLElement, route?: TrainingRoute): Promise<void>;
}

export function joinTrainingPanels(
  workout: FitnessPanel,
  openHistory: () => Promise<FitnessHistoryPanel>,
): TrainingPanel {
  let history: FitnessHistoryPanel | undefined;
  let loading: Promise<FitnessHistoryPanel | undefined> | undefined;
  let visible: FitnessPanel | FitnessHistoryPanel | undefined;
  let visit = 0;
  let released = false;

  function leave(action: 'detach' | 'suspend'): void {
    visit++;
    const previous = visible;
    visible = undefined;
    previous?.[action]();
  }

  function loadHistory(): Promise<FitnessHistoryPanel | undefined> {
    loading ??= openHistory()
      .then((panel) => {
        if (released) {
          panel.free();
          return undefined;
        }
        history = panel;
        return panel;
      })
      .finally(() => {
        loading = undefined;
      });
    return loading;
  }

  return {
    async mount(host, route = '/training/today') {
      if (released) return;
      const next = route === '/training/history' ? history : workout;
      if (next !== visible) leave('detach');
      const ticket = ++visit;
      try {
        if (route === '/training/history') {
          const panel = history ?? (await loadHistory());
          if (!panel || ticket !== visit) return;
          visible = panel;
          await panel.mount(host);
        } else {
          visible = workout;
          await workout.mount(host, route);
        }
      } catch (error) {
        if (ticket === visit) throw error;
      }
    },
    day: (date) => visible?.day(date),
    refresh: () => visible?.refresh(),
    profile(row) {
      if (visible === workout) workout.profile(row);
      else visible?.refresh();
    },
    online(value) {
      if (visible === workout) workout.online(value);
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
      history?.free();
    },
  };
}
