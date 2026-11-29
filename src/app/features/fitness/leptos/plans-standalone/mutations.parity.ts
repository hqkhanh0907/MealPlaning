import { loadLeptosModule } from '../../../../core/leptos-module';
import { inventoryChoices } from '../../../../core/models/exercise-discovery';
import type {
  ActiveTrainingPlan,
  AiTrainingPlanDraft,
  PersonalTrainingPlanDraft,
  TrainingPlanSummary,
} from '../../../../core/models/fitness.types';
import {
  recommendWorkout,
  type WorkoutPlanOption,
  type WorkoutPreferences,
} from '../../../../core/models/workout-plan-recommendation';
import { defaultExercisePlaces } from '../../../../core/repositories/exercise-place.repository';
import type { FitnessCommand } from '../standalone/data';
import { installWorkoutTestElements } from '../standalone/fitness-test-env';
import type { PlansModule, StandaloneFitnessPlans } from './types';

beforeAll(installWorkoutTestElements);

const today = '2026-11-29';
const receiptId = 'b1946ac9-2b3e-4f04-9466-e985b7c1b90f';
const customId = '627044cc-9a9e-4338-aaa8-67b8184d393e';
const presetId = 'plan_two_dumbbells_floor';
const profile = { birth_date: '1988-01-01' };
const aiEnvironment = { online: true, configured: true, profile };
const place = { ...defaultExercisePlaces[0], equipment: ['hex-dumbbell'] };
const schedule = { weekdays: [1, 4], minutes: 35 };
const baselineInput: WorkoutPreferences = {
  age: 38,
  ...schedule,
  equipment: place.equipment,
  avoid: [],
  frequency: null,
  familiarVolume: false,
};
const preset: TrainingPlanSummary = {
  id: presetId,
  name: 'Hai tạ đơn và sàn',
  description: null,
  frequency: 2,
  type: 'full_body',
  source: 'preset',
  is_active: 0,
  created_at: today,
  updated_at: null,
  training_days: 2,
  planned_exercises: 0,
};
const originalDraft: PersonalTrainingPlanDraft = {
  name: 'Giáo án đang dùng',
  days: [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => ({
    dayOfWeek,
    name: dayOfWeek === 1 ? 'Buổi tập' : 'Ngày nghỉ',
    isRestDay: dayOfWeek !== 1,
    exercises:
      dayOfWeek === 1
        ? [
            {
              exerciseId: 'push-up',
              sets: 3,
              repsMin: 8,
              repsMax: 12,
              restSeconds: 90,
              notes: null,
            },
          ]
        : [],
  })),
};

type Command = FitnessCommand & { id?: string };
type Write = Extract<FitnessCommand, { op: 'saveFitnessPlan' | 'createFitnessAiPlan' }>;
interface PlanReceipt {
  planId: string;
  kind: Write['op'];
}
interface EditorView {
  name: string;
  saving: boolean;
  error: string | null;
}
interface MutationSnapshot {
  error: string | null;
  ai: { visible: boolean; busy: boolean; draft: AiTrainingPlanDraft | null };
  finder: { context: WorkoutPreferences | null };
  week: { plan: ActiveTrainingPlan | null };
}
interface MutationHarness {
  session: StandaloneFitnessPlans;
  host: HTMLElement;
  writes: Write[];
  commits: string[];
  receiptReads: string[];
  effects: string[];
  navigations: string[];
  commit(command: Write): string;
  receipt(requestId: string): PlanReceipt | null;
  editor(): EditorView | undefined;
  active(): ActiveTrainingPlan;
  setActive(row: ActiveTrainingPlan): void;
  setHomeUnavailable(unavailable: boolean): void;
  signOut(): void;
  setWrite(next: (command: Write) => Promise<unknown>): void;
  setReceiptRead(next: (requestId: string) => Promise<PlanReceipt | null>): void;
  setEnvironment(next: () => unknown): void;
  setAi(next: (input: unknown) => Promise<unknown>): void;
  snapshot(): MutationSnapshot;
  review(): Promise<void>;
}

function storedPlan(id: string, draft: PersonalTrainingPlanDraft): ActiveTrainingPlan {
  return {
    ...preset,
    id,
    name: draft.name.trim(),
    source: 'custom',
    is_active: 1,
    days: draft.days.map((day, index) => {
      const dayId = `${id}-${day.dayOfWeek}`;
      return {
        id: dayId,
        training_plan_id: id,
        name: day.name,
        day_of_week: day.dayOfWeek,
        is_rest_day: day.isRestDay ? 1 : 0,
        sort_order: index,
        exercises: day.exercises.map((exercise, position) => ({
          id: `${dayId}-${position}`,
          training_plan_day_id: dayId,
          exercise_id: exercise.exerciseId,
          exercise_name: exercise.exerciseId,
          exercise_name_vi: null,
          category: 'compound',
          muscle_group: 'chest',
          equipment: null,
          sets: exercise.sets,
          reps_min: exercise.repsMin,
          reps_max: exercise.repsMax,
          rest_seconds: exercise.restSeconds,
          notes: exercise.notes,
          sort_order: position,
        })),
      };
    }),
  };
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}

function baselineOption(): WorkoutPlanOption {
  const option = recommendWorkout(baselineInput).plans.find((item) => item.sourceId === presetId);
  if (!option?.adjusted) throw Error('The Angular fixture must recommend a shifted preset.');
  return option;
}

function aiDraft(name: string): AiTrainingPlanDraft {
  const option = baselineOption();
  return {
    name,
    description: 'Giáo án ở nhà',
    rationale: 'Phù hợp với lịch đã chọn',
    days: option.days,
    frequency: option.frequency,
  };
}

describe('training plan mutations through the signed WASM controller', () => {
  const releases: (() => void)[] = [];
  afterEach(() => {
    while (releases.length) releases.pop()?.();
  });

  async function setup(
    owner = 'owner',
    host: HTMLElement = document.createElement('div'),
  ): Promise<MutationHarness> {
    const wasm = (await loadLeptosModule()) as unknown as PlansModule;
    let current = true;
    let active = storedPlan(customId, originalDraft);
    let generation = 0;
    let homeUnavailable = false;
    const writes: Write[] = [];
    const commits: string[] = [];
    const receiptReads: string[] = [];
    const receipts = new Map<string, PlanReceipt>();
    const plans = new Map([[active.id, active]]);
    const effects: string[] = [];
    const navigations: string[] = [];
    let editor: EditorView | undefined;
    let onWrite = async (command: Write): Promise<unknown> => commit(command);
    let onReceipt = async (id: string): Promise<PlanReceipt | null> => receipt(id);
    let onAi = async (_input: unknown): Promise<unknown> => null;
    let environment = (): unknown => aiEnvironment;

    function commit(command: Write): string {
      const requestId = command.requestId;
      if (!requestId) throw Error('Missing fixture request ID');
      const ai = command.op === 'createFitnessAiPlan';
      const id = !ai && command.sourceId === customId ? customId : requestId;
      const row = storedPlan(id, command.draft);
      if (ai) {
        row.source = 'ai';
        row.type = 'ai_custom';
        row.description = command.draft.description;
      }
      setActive(row);
      receipts.set(requestId, { kind: command.op, planId: id });
      commits.push(id);
      return id;
    }
    function receipt(id: string): PlanReceipt | null {
      return receipts.get(id) ?? null;
    }
    function setActive(row: ActiveTrainingPlan): void {
      plans.set(active.id, { ...active, is_active: 0 });
      active = row;
      plans.set(row.id, row);
    }

    const session = wasm.openStandaloneFitnessPlans(owner, `${owner}-generation`, (name, value) => {
      if (name === 'current') return current;
      effects.push(name);
      if (!current) throw Error('Effect reached a signed-out account');
      switch (name) {
        case 'command': {
          const command = value as Command;
          switch (command.op) {
            case 'fitnessHome':
              if (homeUnavailable) throw Error('Reload unavailable');
              return { active: null, exercises: [] };
            case 'fitnessPlans':
              return { activePlan: active, plans: [preset, ...plans.values()] };
            case 'fitnessHistoryTrend':
              return { stats: {} };
            case 'fitnessFinderSchedule':
              return schedule;
            case 'fitnessPlanSummary':
              return plans.get(command.id!) ?? null;
            case 'fitnessPlanDays':
              return plans.get(command.id!)?.days ?? [];
            case 'fitnessPlanReceipt':
              receiptReads.push(command.requestId);
              return onReceipt(command.requestId);
            case 'saveFitnessPlan':
            case 'createFitnessAiPlan':
              writes.push(command);
              return onWrite(command);
            case 'saveFitnessFinderSchedule':
            case 'seedFitnessExercises':
              return null;
          }
          throw Error(command.op);
        }
        case 'seed':
        case 'reminders':
        case 'changed':
        case 'finderDefaultPlace':
          return;
        case 'uuid':
          generation++;
          return generation === 1 ? receiptId : 'c1946ac9-2b3e-4f04-9466-e985b7c1b90f';
        case 'purpose':
          return '';
        case 'finderInputs':
          return { profile, places: [place], placeId: place.id, gear: inventoryChoices };
        case 'finderSavePlace':
          return [value];
        case 'environment':
          return environment();
        case 'requestAi':
          return onAi(value);
        case 'navigate':
          navigations.push(String(value));
          return true;
        case 'showEditor':
          editor = value as EditorView;
          return;
        case 'closeEditor':
          editor = undefined;
          return;
      }
      throw Error(name);
    });
    if (!host.isConnected) document.body.append(host);
    releases.push(() => {
      session.free();
      host.remove();
    });
    session.attach(host);
    await session.enter(today);

    return {
      session,
      host,
      writes,
      commits,
      receiptReads,
      effects,
      navigations,
      commit,
      receipt,
      editor: () => editor,
      active: () => active,
      setActive,
      setHomeUnavailable: (unavailable: boolean) => (homeUnavailable = unavailable),
      signOut: () => (current = false),
      setWrite: (next: typeof onWrite) => (onWrite = next),
      setReceiptRead: (next: typeof onReceipt) => (onReceipt = next),
      setEnvironment: (next: typeof environment) => (environment = next),
      setAi: (next: typeof onAi) => (onAi = next),
      snapshot: () => JSON.parse(session.snapshot()) as MutationSnapshot,
      async review() {
        await session.action('finder');
        await session.action('finderAvoid', 'none');
        await session.action('finderSubmit');
      },
    };
  }

  it('reconciles a custom editor save after a lost receipt and a read outage', async () => {
    const p = await setup();
    const name = 'Lịch riêng đã chỉnh';
    p.setWrite(async (command) => {
      p.commit(command);
      throw Error('Lost write receipt');
    });
    p.setReceiptRead(async () => {
      throw Error('Receipt read unavailable');
    });

    await p.session.action('editPlan', customId);
    expect(p.editor()?.name).toBe(originalDraft.name);
    await p.session.action('editorName', name);
    await p.session.action('editorSave');
    expect(p.editor()).toEqual(
      jasmine.objectContaining({ name, saving: false, error: jasmine.any(String) }),
    );
    expect(p.active().id).toBe(customId);
    expect(p.active().name).toBe(name);
    expect(p.writes).toEqual([
      {
        op: 'saveFitnessPlan',
        requestId: receiptId,
        sourceId: customId,
        draft: { ...originalDraft, name },
      },
    ]);
    expect(p.receiptReads).toEqual([receiptId]);

    await p.session.refresh(today);
    expect(p.writes.length).toBe(1);
    expect(p.editor()?.name).toBe(name);

    p.setReceiptRead(async (id) => p.receipt(id));
    await p.session.action('editorSave');
    expect(p.editor()).toBeUndefined();
    expect(p.receiptReads).toEqual([receiptId, receiptId]);
    expect(p.writes.length).toBe(1);
    expect(p.commits).toEqual([customId]);
    expect(p.effects.filter((effect) => effect === 'uuid').length).toBe(1);
    expect(p.effects.filter((effect) => effect === 'changed').length).toBe(1);
  });

  it('discards a custom save receipt when another account opens the same surface', async () => {
    const p = await setup();
    const started = deferred<void>();
    const completed = deferred<PlanReceipt | null>();
    p.setWrite(async (command) => {
      p.commit(command);
      throw Error('Lost write receipt');
    });
    p.setReceiptRead(async () => {
      started.resolve();
      return completed.promise;
    });

    const name = 'Tên riêng của chủ trước';
    await p.session.action('editPlan', customId);
    await p.session.action('editorName', name);
    const oldSave = p.session.action('editorSave');
    const rejection = expectAsync(oldSave).toBeRejectedWithError('Workout account changed.');
    try {
      await Promise.race([started.promise, oldSave]);
      p.signOut();
      p.session.detach();
      const next = await setup('second', p.host);
      const before = next.session.snapshot();
      completed.resolve(p.receipt(receiptId));
      await rejection;

      expect(p.session.snapshot()).toBe('{}');
      expect(next.session.snapshot()).toBe(before);
      expect(next.host.textContent).not.toContain(name);
      expect(next.writes).toEqual([]);
      expect(p.commits).toEqual([customId]);
      expect(p.effects).not.toContain('changed');
      expect(p.navigations).toEqual([]);
    } finally {
      completed.resolve(p.receipt(receiptId));
    }
  });

  it('reuses a confirmed save after the plans reload fails', async () => {
    const p = await setup();
    const name = 'Tên đã lưu';
    p.setWrite(async (command) => {
      const id = p.commit(command);
      p.setHomeUnavailable(true);
      return id;
    });

    await p.session.action('editPlan', customId);
    await p.session.action('editorName', name);
    await p.session.action('editorSave');
    expect(p.editor()?.error).toBe('Reload unavailable');
    expect(p.active().name).toBe(name);
    expect(p.commits).toEqual([customId]);

    p.setHomeUnavailable(false);
    await p.session.action('editorSave');
    expect(p.editor()).toBeUndefined();
    expect(p.writes.map((write) => write.requestId)).toEqual([receiptId]);
    expect(p.commits).toEqual([customId]);
    expect(p.effects.filter((effect) => effect === 'uuid').length).toBe(1);
  });

  it('retries an uncommitted custom save with the same request ID', async () => {
    const p = await setup();
    const name = 'Tên chưa lưu';
    p.setWrite(async () => {
      throw Error('Write request did not arrive');
    });
    await p.session.action('editPlan', customId);
    await p.session.action('editorName', name);
    await p.session.action('editorSave');
    expect(p.editor()?.error).toBe('Write request did not arrive');
    expect(p.active().name).toBe(originalDraft.name);
    expect(p.commits).toEqual([]);
    expect(p.receipt(receiptId)).toBeNull();

    p.setWrite(async (command) => p.commit(command));
    await p.session.action('editorSave');
    expect(p.writes.map((write) => write.requestId)).toEqual([receiptId, receiptId]);
    expect(p.commits).toEqual([customId]);
    expect(p.active().name).toBe(name);
    expect(p.editor()).toBeUndefined();
  });

  it('does not confirm an uncommitted save from an already matching custom plan', async () => {
    const p = await setup();
    p.setWrite(async () => {
      throw Error('Write request did not arrive');
    });
    await p.session.action('editPlan', customId);
    await p.session.action('editorSave');

    expect(p.editor()?.error).toBe('Write request did not arrive');
    expect(p.receipt(receiptId)).toBeNull();
    expect(p.commits).toEqual([]);
    expect(p.effects).not.toContain('changed');
  });

  it('rejects a mismatched write reply even when the current plan already matches', async () => {
    const p = await setup();
    const wrongId = '9406c3fb-505c-499d-8d62-454f09b65df0';
    p.setWrite(async () => wrongId);
    await p.session.action('editPlan', customId);
    await p.session.action('editorSave');
    expect(p.editor()?.error).toBeTruthy();
    await p.session.action('editorSave');

    expect(p.editor()?.error).toBeTruthy();
    expect(p.receipt(receiptId)).toBeNull();
    expect(p.commits).toEqual([]);
    expect(p.effects).not.toContain('changed');
  });

  it('keeps a save error when another plan replaces the acknowledged edit before retry', async () => {
    const p = await setup();
    const replacement = storedPlan('9406c3fb-505c-499d-8d62-454f09b65df0', originalDraft);
    p.setWrite(async (command) => {
      const id = p.commit(command);
      p.setHomeUnavailable(true);
      return id;
    });
    await p.session.action('editPlan', customId);
    await p.session.action('editorName', 'Lịch riêng đã lưu');
    await p.session.action('editorSave');
    expect(p.editor()?.error).toBe('Reload unavailable');

    p.setActive(replacement);
    p.setHomeUnavailable(false);
    await p.session.action('editorSave');

    expect(p.editor()?.error).toContain('Giáo án đã thay đổi');
    expect(p.active().id).toBe(replacement.id);
    expect(p.writes.map((write) => write.requestId)).toEqual([receiptId]);
    expect(p.commits).toEqual([customId]);
  });

  it('reads back a shifted Finder plan only after explicit confirmation', async () => {
    const p = await setup();
    const baseline = baselineOption();
    p.setWrite(async (command) => {
      p.commit(command);
      throw Error('Lost write receipt');
    });

    await p.review();
    const actionId = `regular:${presetId}`;
    await p.session.action('finderApply', actionId);
    expect(p.writes).toEqual([]);
    await p.session.action('finderConfirm', presetId);
    await p.session.action('finderApply', actionId);

    const suffix = baseline.shortened ? 'Rút gọn' : 'Đổi lịch';
    expect(p.writes).toEqual([
      {
        op: 'saveFitnessPlan',
        sourceId: presetId,
        expectedActiveId: customId,
        requestId: receiptId,
        draft: { name: `${baseline.name} · ${suffix}`, days: baseline.days },
      },
    ]);
    expect(p.commits).toEqual([receiptId]);
    expect(p.receiptReads).toEqual([receiptId]);
    expect(p.navigations).toEqual(['/training/today']);
  });

  it('shows an AI provider rejection and rejects an invalid draft before writing', async () => {
    const p = await setup();
    await p.review();
    expect(p.snapshot().ai.visible).toBeTrue();
    p.setAi(async () => {
      throw Error('Phản hồi AI không hợp lệ');
    });
    await p.session.action('aiGenerate');
    expect(p.snapshot().error).toBe('Phản hồi AI không hợp lệ');
    expect(p.snapshot().ai.draft).toBeNull();

    p.setAi(async () => ({ ...aiDraft('Bản nháp thiếu ngày'), days: [] }));
    await p.session.action('aiGenerate');
    expect(p.snapshot().ai.draft?.name).toBe('Bản nháp thiếu ngày');
    await p.session.action('aiAccept');
    expect(p.snapshot().error).toBe('Bản nháp cần đủ bảy ngày riêng biệt và ghi đúng ngày nghỉ.');
    expect(p.writes).toEqual([]);
    expect(p.navigations).toEqual([]);
  });

  it('keeps an AI draft when the active plan changes before acceptance', async () => {
    const p = await setup();
    await p.review();
    const draft = aiDraft('Lịch AI đã xem');
    p.setAi(async () => draft);
    await p.session.action('aiGenerate');
    const interveningId = '9406c3fb-505c-499d-8d62-454f09b65df0';
    p.setActive(storedPlan(interveningId, originalDraft));
    p.setWrite(async (command) => {
      if (command.expectedActiveId !== p.active().id) {
        throw Error('Giáo án đang dùng đã thay đổi. Hãy mở lại bản xem trước.');
      }
      return p.commit(command);
    });
    await p.session.action('aiAccept');

    expect(p.writes).toEqual([
      { op: 'createFitnessAiPlan', requestId: receiptId, expectedActiveId: customId, draft },
    ]);
    expect(p.snapshot().error).toContain('Giáo án đang dùng đã thay đổi');
    expect(p.snapshot().ai.draft).toEqual(draft);
    expect(p.active().id).toBe(interveningId);
    expect(p.commits).toEqual([]);
    expect(p.navigations).toEqual([]);
  });

  it('does not generate a draft under Finder conditions changed during the environment read', async () => {
    const p = await setup();
    await p.review();
    expect(p.snapshot().finder.context?.minutes).toBe(35);
    const started = deferred<void>();
    const completed = deferred<typeof aiEnvironment>();
    p.setEnvironment(() => {
      p.setEnvironment(() => aiEnvironment);
      started.resolve();
      return completed.promise;
    });
    p.setAi(async () => aiDraft('Kết quả đến trễ'));
    const previous = p.session.action('aiGenerate');
    try {
      await Promise.race([started.promise, previous]);
      await p.session.action('finderEdit');
      await p.session.action('finderMinutes', '40');
      await p.session.action('finderSubmit');
      expect(p.snapshot().finder.context?.minutes).toBe(40);
      completed.resolve(aiEnvironment);
      await previous;
      expect(p.effects).not.toContain('requestAi');
      expect(p.snapshot().ai.draft).toBeNull();
    } finally {
      completed.resolve(aiEnvironment);
    }
  });

  it('does not accept a replacement draft from an earlier click delayed by the environment read', async () => {
    const p = await setup();
    await p.review();
    const first = aiDraft('Bản nháp thứ nhất');
    const replacement = aiDraft('Bản nháp thay thế');
    p.setAi(async () => first);
    await p.session.action('aiGenerate');
    expect(p.snapshot().ai.draft).toEqual(first);

    const started = deferred<void>();
    const completed = deferred<typeof aiEnvironment>();
    p.setEnvironment(() => {
      p.setEnvironment(() => aiEnvironment);
      started.resolve();
      return completed.promise;
    });
    const accept = p.session.action('aiAccept');
    try {
      await Promise.race([started.promise, accept]);
      await p.session.action('aiDismiss');
      p.setAi(async () => replacement);
      await p.session.action('aiGenerate');
      expect(p.snapshot().ai.draft).toEqual(replacement);
      completed.resolve(aiEnvironment);
      await accept;
      expect(p.snapshot().ai.draft).toEqual(replacement);
      expect(p.writes).toEqual([]);
      expect(p.navigations).toEqual([]);
    } finally {
      completed.resolve(aiEnvironment);
    }
  });

  it('refreshes a committed AI plan after draft dismissal without navigating to Today', async () => {
    const p = await setup();
    await p.review();
    const draft = aiDraft('Lịch AI đã chọn');
    p.setAi(async () => draft);
    await p.session.action('aiGenerate');
    const started = deferred<void>();
    const completed = deferred<string>();
    p.setWrite(async (command) => {
      p.commit(command);
      started.resolve();
      return completed.promise;
    });
    const remindersBefore = p.effects.filter((effect) => effect === 'reminders').length;
    const accept = p.session.action('aiAccept');
    try {
      await Promise.race([started.promise, accept]);
      await p.session.action('aiDismiss');
      completed.resolve(receiptId);
      await accept;

      expect(p.commits).toEqual([receiptId]);
      expect(p.effects.filter((effect) => effect === 'reminders').length).toBe(remindersBefore + 1);
      expect(p.effects).toContain('changed');
      expect(p.snapshot().week.plan?.id).toBe(receiptId);
      expect(p.snapshot().ai.draft).toBeNull();
      expect(p.navigations).toEqual([]);
    } finally {
      completed.resolve(receiptId);
    }
  });

  it('drops AI results after dismissal and after a change of account', async () => {
    const p = await setup();
    await p.review();
    const completed = deferred<AiTrainingPlanDraft>();
    const started = deferred<void>();
    p.setAi(async () => {
      started.resolve();
      return completed.promise;
    });
    const dismissed = p.session.action('aiGenerate');
    try {
      await Promise.race([started.promise, dismissed]);
      await p.session.action('aiDismiss');
      completed.resolve(aiDraft('Bản nháp đã bỏ'));
      await dismissed;
      expect(p.snapshot().ai.draft).toBeNull();
      await p.session.action('aiAccept');
      expect(p.writes).toEqual([]);
    } finally {
      completed.resolve(aiDraft('Bản nháp đã bỏ'));
    }

    const afterSignOut = deferred<AiTrainingPlanDraft>();
    const requested = deferred<void>();
    p.setAi(async () => {
      requested.resolve();
      return afterSignOut.promise;
    });
    const oldRequest = p.session.action('aiGenerate');
    const rejection = expectAsync(oldRequest).toBeRejectedWithError('Workout account changed.');
    try {
      await Promise.race([requested.promise, oldRequest]);
      p.signOut();
      p.session.detach();
      const next = await setup('second', p.host);
      const before = next.session.snapshot();
      afterSignOut.resolve(aiDraft('Bản nháp của chủ trước'));
      await rejection;
      expect(p.session.snapshot()).toBe('{}');
      expect(next.session.snapshot()).toBe(before);
      expect(next.host.textContent).not.toContain('Bản nháp của chủ trước');
      expect(p.writes).toEqual([]);
      expect(next.writes).toEqual([]);
    } finally {
      afterSignOut.resolve(aiDraft('Bản nháp của chủ trước'));
    }
  });
});
