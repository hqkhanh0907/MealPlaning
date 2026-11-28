import { TestBed } from '@angular/core/testing';
import FitnessHistoryPage from '../../history/history.page';
import { WorkoutRepository } from '../../../../core/repositories/workout.repository';
import { WorkoutNavigation } from '../../workout-navigation';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { installWorkoutTestElements } from '../standalone/fitness-test-env';
import type { FitnessHistoryModule } from './types';
beforeAll(installWorkoutTestElements);
const day = '2025-02-03',
  owner = 'owner-a';
const set = {
  id: 'set-1',
  set_number: 1,
  weight_kg: 24,
  reps: 8,
  rest_seconds: 60,
  duration_seconds: null as number | null,
  status: 'logged',
  effort: 'easy',
  legacy_unit_unknown: 0,
};
const exercise = {
  id: 'row-a',
  exercise_id: 'dumbbell-floor-press',
  exercise_name: 'Floor press',
  exercise_name_vi: 'Đẩy tạ',
  planned_sets: 3,
  planned_min: 8,
  planned_max: 10,
  planned_rest: 60,
  planned_notes: 'Chậm',
  original_exercise_id: null,
  completion_note: 'Tốt',
  sets: [set, { ...set, id: 'skip', status: 'skipped', set_number: 2 }],
};
const free = {
  id: 'completed',
  date: day,
  training_day_name: 'Buổi thử',
  mode: 'free',
  origin: 'free',
  source_session_id: null as string | null,
  started_at: '2025-02-03T01:00:00Z',
  place_id: 'gym',
  duration_minutes: 35,
  total_volume: 192,
  exercises: [exercise],
};
const guided = {
  ...free,
  id: 'older',
  date: '2025-01-05',
  mode: 'guided',
  training_day_name: 'Theo giáo án',
  exercises: [],
};
const stats = {
  currentWeekVolume: 192,
  previousWeekVolume: 0,
  weeklyAvgWeightKg: null,
  weightSource: null,
  workoutStreakWeeks: 1,
  volumeByMuscle: [],
  strength: [],
};
interface HistoryFixture {
  writes: string[];
  routes: string[];
  changes: string[];
  entries(): (typeof free)[];
  setCurrent(active: boolean): void;
  setActive(active: boolean): void;
  loseDelete(): void;
  failTrend(): void;
  effects(op: string, data?: unknown): unknown;
}
function fixture(): HistoryFixture {
  let entries = structuredClone([free, guided]),
    current = true,
    active: typeof free | null = null;
  const writes: string[] = [],
    routes: string[] = [],
    changes: string[] = [];
  let loseDelete = false,
    brokenTrend = false;
  return {
    writes,
    routes,
    changes,
    entries: () => entries,
    setCurrent: (v: boolean) => (current = v),
    setActive: (v: boolean) => (active = v ? structuredClone(free) : null),
    loseDelete: () => (loseDelete = true),
    failTrend: () => (brokenTrend = true),
    effects(op: string, data?: unknown): unknown {
      const c = data as {
        op: string;
        id: string;
        sessionId: string;
        setId: string;
        input: { weightKg: number; reps: number; durationSeconds?: number | null };
        placeId: string;
        sourceId: string;
      };
      switch (op) {
        case 'current':
          return current;
        case 'clock':
          return { date: day, iso: '2025-02-03T07:00:00Z' };
        case 'navigate':
          routes.push(data as string);
          return true;
        case 'changed':
          changes.push('changed');
          return;
        case 'unit':
          return null;
        case 'facts':
          return { name: 'Đẩy tạ', required: ['dumbbell'], gearLabels: { dumbbell: 'Tạ đơn' } };
        case 'command':
          switch (c.op) {
            case 'fitnessHistoryList':
              return structuredClone(entries);
            case 'fitnessHistoryTrend':
              if (brokenTrend) throw Error('trend unavailable');
              return { stats, weeks: [] };
            case 'getSession':
              return structuredClone(entries.find((s) => s.id === c.sessionId) ?? active);
            case 'reviseCompletedSet': {
              writes.push(c.op);
              const e = entries[0];
              e.exercises[0].sets[0].weight_kg = c.input.weightKg;
              e.exercises[0].sets[0].reps = c.input.reps;
              e.exercises[0].sets[0].duration_seconds = c.input.durationSeconds ?? null;
              e.total_volume = c.input.weightKg * c.input.reps;
              return structuredClone(e);
            }
            case 'deleteHistorySession':
              writes.push(c.op);
              entries = entries.filter((e) => e.id !== c.id);
              if (loseDelete) {
                loseDelete = false;
                throw Error('lost receipt');
              }
              return null;
            case 'fitnessDefaultPlace':
              return 'gym';
            case 'getActiveSession':
              return structuredClone(active);
            case 'previewMovements':
              return {
                placeId: 'gym',
                placeName: 'Phòng thử',
                equipment: ['dumbbell'],
                movements: [{ exerciseId: 'dumbbell-floor-press' }],
              };
            case 'replaySession':
              writes.push(c.op);
              active = {
                ...structuredClone(free),
                id: 'new-workout',
                source_session_id: c.sourceId,
                started_at: '2025-02-03T07:00:00Z',
              };
              return active.id;
            case 'fitnessLastSets':
              return [];
          }
      }
      throw Error('Unexpected effect ' + op + ' ' + JSON.stringify(data));
    },
  };
}
describe('standalone Fitness history', () => {
  it('matches the original grouped view and preserves quantity units, confirmations and lost delete acknowledgement', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessHistoryModule;
    const backend = fixture(),
      history = TestBed.configureTestingModule({
        imports: [FitnessHistoryPage],
        providers: [
          {
            provide: WorkoutRepository,
            useValue: {
              recentSessions: async (n: number) => {
                expect(n).toBe(20);
                return structuredClone(backend.entries());
              },
              progressSummary: async () => stats,
              weeklyVolumes: async () => [],
            },
          },
          { provide: WorkoutNavigation, useValue: { back: () => false } },
        ],
      }).createComponent(FitnessHistoryPage);
    history.detectChanges();
    await history.componentInstance.refresh();
    history.detectChanges();
    await history.whenStable();
    history.detectChanges();
    const host = document.createElement('div');
    host.className = 'ion-page';
    document.body.append(host);
    const p = wasm.openStandaloneFitnessHistory(owner, 'g', backend.effects);
    try {
      p.attach(host);
      await p.enter(day);
      const labels = (root: Element, sel: string): string[] =>
        Array.from(root.querySelectorAll(sel), (e) => e.textContent!.replace(/\s+/g, ' ').trim());
      expect(labels(host, '.week-block__header h2')).toEqual(
        labels(history.nativeElement, '.week-block__header h2'),
      );
      expect(
        labels(
          host,
          '.session-card__day-name, .session-card__date-text, .session-card__stats .stat',
        ),
      ).toEqual(
        labels(
          history.nativeElement,
          '.session-card__day-name, .session-card__date-text, .session-card__stats .stat',
        ),
      );
      expect(host.querySelectorAll('details').length).toBe(2);
      await p.action('editSet', 'completed', 'set-1');
      expect(host.querySelector<HTMLInputElement>('#history-set-weight')?.value).toBe('12');
      await p.action('editWeight', 'completed', '15');
      await p.action('editAmount', 'completed', '9');
      await p.action('saveSet', 'completed');
      expect(backend.entries()[0].exercises[0].sets[0].weight_kg).toBe(30);
      expect(backend.writes).toEqual(['reviseCompletedSet']);
      await p.action('requestDelete', 'completed');
      await p.action('clear', 'completed');
      expect(backend.entries().length).toBe(2);
      expect(backend.changes).toEqual(['changed']);
      await p.action('requestDelete', 'completed');
      backend.loseDelete();
      await p.action('confirmDelete', 'completed');
      expect(backend.writes).toEqual(['reviseCompletedSet', 'deleteHistorySession']);
      expect(backend.changes).toEqual(['changed', 'changed']);
      expect(host.querySelectorAll('details').length).toBe(1);
      backend.setCurrent(false);
      expect(JSON.parse(p.snapshot()).groups.length).toBe(0);
    } finally {
      await settledFrame();
      p.free();
      history.destroy();
      host.remove();
    }
  });
  it('separates trend failures and replays to a new session only after the current preview is confirmed', async () => {
    const wasm = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
      b = fixture();
    b.failTrend();
    const h = wasm.openStandaloneFitnessHistory(owner, 'g', b.effects),
      root = document.createElement('div');
    root.className = 'ion-page';
    document.body.append(root);
    try {
      h.attach(root);
      await h.enter(day);
      expect(root.textContent).toContain('Chưa tải được số liệu tiến bộ.');
      expect(root.querySelectorAll('details').length).toBe(2);
      const before = structuredClone(b.entries());
      await h.action('prepareReplay', 'completed');
      expect(b.writes).toEqual([]);
      expect(root.textContent).toContain('Phòng thử');
      await h.action('startReplay', 'completed');
      expect(b.routes).toEqual(['/training/session']);
      expect(b.writes).toEqual(['replaySession']);
      expect(b.entries()).toEqual(before);
    } finally {
      await settledFrame();
      h.free();
      root.remove();
    }
  });
});

function settledFrame(): Promise<void> {
  return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));
}

describe('Fitness history in-flight actions', () => {
  it('requires an explicit Resume when the creation receipt was lost', async () => {
    const module = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
      b = fixture();
    let attempted = false;
    const h = module.openStandaloneFitnessHistory(owner, 'g', (op, arg) => {
      const c = arg as { op: string };
      if (op === 'command' && c.op === 'replaySession') {
        b.effects(op, arg);
        attempted = true;
        throw Error('reply lost');
      }
      return b.effects(op, arg);
    });
    const root = document.createElement('div');
    root.className = 'ion-page';
    document.body.append(root);
    try {
      h.attach(root);
      await h.enter(day);
      await h.action('prepareReplay', 'completed');
      await h.action('startReplay', 'completed');
      expect(attempted).toBeTrue();
      expect(b.writes).toEqual(['replaySession']);
      expect(b.routes).toEqual([]);
      expect(root.querySelector('.session-replay')?.textContent).toContain(
        'Tiếp tục buổi đang tập',
      );
      await h.action('resume', 'completed');
      expect(b.routes).toEqual(['/training/session']);
    } finally {
      await settledFrame();
      h.free();
      root.remove();
    }
  });
  it('ignores a delayed preview after the user closes it, and a read after the lease ends', async () => {
    const module = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
      b = fixture();
    let waiting!: () => void, reply!: (v: unknown) => void;
    const ready = new Promise<void>((r) => (waiting = r));
    const h = module.openStandaloneFitnessHistory(owner, 'g', (op, arg) => {
      if (op === 'command' && (arg as { op: string }).op === 'previewMovements') {
        waiting();
        return new Promise((r) => (reply = r));
      }
      return b.effects(op, arg);
    });
    const root = document.createElement('div');
    root.className = 'ion-page';
    document.body.append(root);
    try {
      h.attach(root);
      await h.enter(day);
      const pending = h.action('prepareReplay', 'completed');
      await ready;
      await h.action('clear', 'completed');
      reply({ placeId: 'private', placeName: 'private preview', equipment: [], movements: [] });
      await pending;
      expect(root.textContent).not.toContain('private preview');
      expect(b.writes).toEqual([]);
      b.setCurrent(false);
      await expectAsync(h.refresh(day)).toBeRejected();
      expect(JSON.parse(h.snapshot()).groups).toEqual([]);
    } finally {
      await settledFrame();
      h.free();
      root.remove();
    }
  });
  it('remains in the same detail and confirms a set revision by reading instead of resubmitting', async () => {
    const module = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
      b = fixture();
    const h = module.openStandaloneFitnessHistory(owner, 'g', (op, arg) => {
      const c = arg as { op: string };
      const output = b.effects(op, arg);
      if (op === 'command' && c.op === 'reviseCompletedSet') throw Error('receipt lost');
      return output;
    });
    const root = document.createElement('div');
    root.className = 'ion-page';
    document.body.append(root);
    try {
      h.attach(root);
      await h.enter(day);
      const details = root.querySelector<HTMLDetailsElement>('details')!;
      details.open = true;
      Array.from(details.querySelectorAll<HTMLElement>('.session-sets ion-button'))
        .find((button) => button.textContent?.trim() === 'Sửa')!
        .click();
      await settledFrame();
      const field = details.querySelector<HTMLInputElement>('#history-set-weight')!;
      expect(field.value).toBe('12');
      field.focus();
      field.value = '';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await h.action('saveSet', 'completed');
      expect(b.writes.length).toBe(0);
      expect(root.textContent).toContain('Nhập mức tạ từ 0 đến 250 kg.');
      field.value = '14.5';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      const form = details.querySelector<HTMLFormElement>('form')!;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await settledFrame();
      expect(details.open).toBeTrue();
      expect(b.entries()[0].exercises[0].sets[0].weight_kg).toBe(29);
      expect(b.writes).toEqual(['reviseCompletedSet']);
      expect(details.querySelector('#history-set-weight')).toBeNull();
    } finally {
      await settledFrame();
      h.free();
      root.remove();
    }
  });
});

describe('Fitness history privacy', () => {
  it('removes visible history when a valid render lease changes before the next action', async () => {
    const m = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
      b = fixture();
    const p = m.openStandaloneFitnessHistory(owner, 'g', b.effects),
      root = document.createElement('div');
    root.className = 'ion-page';
    document.body.append(root);
    try {
      p.attach(root);
      await p.enter(day);
      expect(root.textContent).toContain('Buổi thử');
      b.setCurrent(false);
      await expectAsync(p.action('toggleTrend')).toBeRejected();
      expect(root.querySelector('details')).toBeNull();
      expect(JSON.parse(p.snapshot()).groups).toEqual([]);
    } finally {
      await settledFrame();
      p.free();
      root.remove();
    }
  });
});

describe('Fitness history after a committed replay', () => {
  for (const failedRead of ['getSession', 'fitnessLastSets']) {
    it(
      'offers the active session without another creation when ' + failedRead + ' fails',
      async () => {
        const module = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
          b = fixture();
        let made = false;
        const panel = module.openStandaloneFitnessHistory(owner, 'g', (op, raw) => {
          const c = raw as { op: string };
          if (op === 'command' && made && c.op === failedRead) throw Error('follow-up unavailable');
          const result = b.effects(op, raw);
          if (op === 'command' && c.op === 'replaySession') made = true;
          return result;
        });
        const root = document.createElement('div');
        root.className = 'ion-page';
        document.body.append(root);
        try {
          panel.attach(root);
          await panel.enter(day);
          await panel.action('prepareReplay', 'completed');
          await panel.action('startReplay', 'completed');
          expect(root.querySelector('.session-replay')?.textContent).toContain(
            'Tiếp tục buổi đang tập',
          );
          expect(b.routes).toEqual([]);
          expect(b.writes).toEqual(['replaySession']);
          await panel.action('startReplay', 'completed');
          expect(b.writes).toEqual(['replaySession']);
          await panel.action('resume', 'completed');
          expect(b.routes).toEqual(['/training/session']);
        } finally {
          await settledFrame();
          panel.free();
          root.remove();
        }
      },
    );
  }
});

describe('Fitness history Ionic teardown', () => {
  it('can drop a fullscreen content before Ionic finishes its scheduled dimensions read', async () => {
    const errors = spyOn(console, 'error').and.callThrough(),
      module = (await loadLeptosModule()) as unknown as FitnessHistoryModule;
    const h = module.openStandaloneFitnessHistory(owner, 'g', fixture().effects);
    const app = document.createElement('ion-app'),
      root = document.createElement('div');
    root.className = 'ion-page';
    app.append(root);
    document.body.append(app);
    h.attach(root);
    await h.enter(day);
    h.free();
    expect(root.textContent).toBe('');
    await settledFrame();
    expect(
      errors.calls
        .allArgs()
        .flat()
        .map(String)
        .filter((s) => s.includes('offsetHeight')),
    ).toEqual([]);
    app.remove();
  });
});

describe('timed workout history', () => {
  it('keeps duration, repetitions and the lower weight bound distinct in the real editor', async () => {
    const m = (await loadLeptosModule()) as unknown as FitnessHistoryModule,
      b = fixture();
    const movement = b.entries()[0].exercises[0];
    movement.exercise_id = 'side-plank';
    movement.sets[0].weight_kg = 0;
    movement.sets[0].reps = 0;
    movement.sets[0].duration_seconds = 45;
    const root = document.createElement('div');
    root.className = 'ion-page';
    document.body.append(root);
    const h = m.openStandaloneFitnessHistory(owner, 'g', b.effects);
    try {
      h.attach(root);
      await h.enter(day);
      await h.action('editSet', 'completed', 'set-1');
      expect(root.querySelector<HTMLInputElement>('#history-set-amount')?.value).toBe('45');
      await h.action('editAmount', 'completed', '86401');
      await h.action('saveSet', 'completed');
      expect(b.writes).toEqual([]);
      expect(root.textContent).toContain('Nhập số giây nguyên từ 1 đến 86.400.');
      await h.action('editAmount', 'completed', '46');
      await h.action('saveSet', 'completed');
      expect(b.writes).toEqual(['reviseCompletedSet']);
      expect(movement.sets[0].duration_seconds).toBe(46);
      expect(movement.sets[0].reps).toBe(0);
    } finally {
      await settledFrame();
      h.free();
      root.remove();
    }
  });
});
