import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { modalController } from '@ionic/core';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type {
  ActiveTrainingPlan,
  Exercise,
  PersonalTrainingPlanDraft,
} from '../../../../core/models/fitness.types';
import { ExercisePlaceRepository } from '../../../../core/repositories/exercise-place.repository';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import { PlanEditor } from '../../components/plan-editor/plan-editor';
import type { FitnessCommand } from '../standalone/data';
import { installWorkoutTestElements } from '../standalone/fitness-test-env';
import { openPlanOverlays } from './overlays';
import type { PlansModule } from './types';

beforeAll(installWorkoutTestElements);

function exercise(
  id: string,
  name: string,
  category: Exercise['category'] = 'isolation',
): Exercise {
  return {
    id,
    name,
    name_vi: name,
    muscle_group: 'abs',
    category,
    equipment: null,
    instructions: null,
    source: 'db',
    created_at: '2026-11-29',
  };
}

const plank = exercise('side-plank', 'Plank nghiêng');
const pushup = exercise('push-up', 'Chống đẩy');
const available = Array.from({ length: 42 }, (_, i) => exercise(`available-${i}`, `Bài ${i}`));
const catalog = [plank, pushup, exercise('run', 'Chạy bộ', 'cardio'), ...available];
const plan: ActiveTrainingPlan = {
  id: 'source',
  name: 'Lịch mẫu',
  type: 'full_body',
  frequency: 1,
  source: 'preset',
  description: null,
  is_active: 1,
  training_days: 1,
  planned_exercises: 1,
  created_at: '2026-11-29',
  updated_at: null,
  days: [
    {
      id: 'monday',
      training_plan_id: 'source',
      day_of_week: 1,
      name: 'Buổi đầu',
      is_rest_day: 0,
      sort_order: 0,
      exercises: [
        {
          id: 'exercise',
          training_plan_day_id: 'monday',
          exercise_id: plank.id,
          exercise_name: plank.name,
          exercise_name_vi: plank.name_vi,
          muscle_group: plank.muscle_group,
          category: plank.category,
          equipment: plank.equipment,
          sets: 2,
          reps_min: 30,
          reps_max: 45,
          rest_seconds: 90,
          notes: 'Giữ lưng thẳng',
          sort_order: 0,
        },
      ],
    },
  ],
};

function element<T extends HTMLElement>(host: ParentNode, selector: string): T {
  const target = host.querySelector<T>(selector);
  if (!target) throw Error(`Missing ${selector}`);
  return target;
}

function content(host: ParentNode, selector: string): string {
  return element(host, selector).textContent!.replace(/\s+/g, ' ').trim();
}

function exerciseAction(host: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('ion-button')]
    .map((button) => button.shadowRoot?.querySelector('button'))
    .find((button): button is HTMLButtonElement => button?.getAttribute('aria-label') === label);
}

function input(host: ParentNode, selector: string, value: string, type = 'input'): void {
  const field = element<HTMLInputElement | HTMLSelectElement>(host, selector);
  field.value = value;
  field.dispatchEvent(new Event(type, { bubbles: true }));
}

async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = performance.now() + 3500;
  while (!check()) {
    if (performance.now() > deadline) throw Error(label);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

const selector = (kind: string): string => `ion-modal[data-rust-plans-overlay="${kind}"]`;

describe('training plan editor Ionic overlays', () => {
  it('matches Angular draft edits and picker results through the real editor actions', async () => {
    const issue = 'Lỗi lưu giáo án';
    const writes: PersonalTrainingPlanDraft[] = [];
    let finishWrite!: () => void;
    const saving = new Promise<void>((resolve) => (finishWrite = resolve));
    const legacySave = jasmine.createSpy('savePersonalPlan').and.resolveTo(false);
    const place = { id: 'home', name: 'Nhà', equipment: [] as string[] };
    TestBed.configureTestingModule({
      imports: [PlanEditor],
      providers: [
        provideIonicAngular({ animated: false }),
        { provide: ExercisePlaceRepository, useValue: { list: async () => [place] } },
        {
          provide: FitnessStore,
          useValue: {
            exercises: signal(catalog),
            savePersonalPlan: legacySave,
            errorMessage: signal(issue),
          },
        },
      ],
    });
    const wasm = (await loadLeptosModule()) as unknown as PlansModule;
    const command = async (command: FitnessCommand): Promise<unknown> => {
      switch (command.op) {
        case 'fitnessHome':
          return { exercises: catalog, active: null };
        case 'fitnessPlans':
          return { plans: [plan], activePlan: plan };
        case 'fitnessHistoryTrend':
          return { stats: {} };
        case 'fitnessPlaces':
          return [place];
        case 'saveFitnessPlan':
          writes.push(command.draft);
          await saving;
          throw Error(issue);
        case 'fitnessPlanReceipt':
          return null;
        case 'fitnessPlanSummary':
          return plan;
        case 'fitnessPlanDays':
          return plan.days;
        default:
          throw Error(command.op);
      }
    };
    const session = wasm.openStandaloneFitnessPlans('owner', 'generation', (op, value) => {
      switch (op) {
        case 'current':
          return true;
        case 'seed':
        case 'reminders':
          return;
        case 'purpose':
          return '';
        case 'uuid':
          return 'editor-test';
        case 'command':
          return command(value as FitnessCommand);
        case 'showEditor':
          return overlays.editor(value);
        case 'showPicker':
          return overlays.picker(value as Exercise[]);
        case 'closePicker':
          return overlays.closePicker();
        case 'closeEditor':
          return overlays.closeEditor();
      }
      throw Error(op);
    });
    const overlays = openPlanOverlays(
      wasm,
      { ownerId: 'owner', generation: 'generation', isCurrent: () => true },
      { command },
      (op, id) => session.action(op, id),
    );
    const original = TestBed.createComponent(PlanEditor);
    original.componentRef.setInput('plan', plan);
    const legacy = original.nativeElement as HTMLElement;
    const host = document.createElement('ion-app');
    document.body.append(host);
    try {
      original.detectChanges();
      const editor = element<HTMLIonModalElement>(legacy, 'ion-modal');
      editor.animated = false;
      await until(
        () => !!editor.querySelector('#personal-plan-name'),
        'Angular editor did not present',
      );
      const nativeHost = document.createElement('div');
      host.append(nativeHost);
      session.attach(nativeHost);
      await session.enter('2026-11-29');
      await session.action('editPlan', plan.id);
      const next = element<HTMLIonModalElement>(host, selector('editor'));
      next.animated = false;
      expect(content(next, '.editor-exercise p')).toBe(content(editor, '.editor-exercise p'));
      expect(content(next, '.editor-form h2')).toBe(content(editor, '.editor-form h2'));

      for (const modal of [editor, next]) {
        input(modal, '#personal-plan-name', 'Giáo án của tôi');
        input(modal, '#personal-plan-move', '3', 'change');
      }
      original.detectChanges();
      await until(
        () => content(next, '.editor-form h2').startsWith('T4'),
        'Training day did not move',
      );
      expect(content(next, '.editor-form h2')).toBe(content(editor, '.editor-form h2'));
      const replaceLabel = 'Thay Plank nghiêng';
      const nextOpener = () => exerciseAction(next, replaceLabel);
      const legacyOpener = () => exerciseAction(editor, replaceLabel);
      await until(() => !!nextOpener() && !!legacyOpener(), 'Replace buttons did not render');
      legacyOpener()!.click();
      original.detectChanges();
      nextOpener()!.click();
      const legacyPicker = element<HTMLIonModalElement>(
        legacy,
        'app-exercise-picker-sheet ion-modal',
      );
      legacyPicker.animated = false;
      const populated = (modal: ParentNode | null): boolean =>
        !!modal?.querySelector('[data-exercise-id="available-41"]');
      await until(
        () => populated(legacyPicker) && populated(host.querySelector(selector('picker'))),
        'Exercise selection did not show the complete list',
      );
      const picker = element<HTMLIonModalElement>(host, selector('picker'));
      picker.animated = false;
      const ids = (modal: ParentNode): (string | undefined)[] =>
        [...modal.querySelectorAll<HTMLElement>('[data-exercise-id]')].map(
          (row) => row.dataset['exerciseId'],
        );
      expect(ids(picker)).toEqual(ids(legacyPicker));
      expect(ids(picker).length).toBe(43);
      expect(picker.querySelector('[data-library-navigation]')).toBeNull();
      expect(
        picker.querySelector('[data-exercise-id="push-up"] ion-icon')?.getAttribute('name'),
      ).toBe('add-outline');

      element(picker, '[data-picker-open-filters]').click();
      await until(
        () => picker.getAttribute('aria-label') === 'Lọc bài tập',
        'Filters did not open',
      );
      expect(overlays.back()).toBeTrue();
      await until(
        () => picker.getAttribute('aria-label') === 'Chọn bài tập',
        'Back did not close filters',
      );
      expect(picker.isConnected).toBeTrue();

      input(picker, '#eps-search-input', 'chong day');
      input(legacyPicker, '#eps-search-input', 'chong day');
      original.detectChanges();
      await until(() => ids(picker).length === 1, 'Search did not narrow the list');
      expect(ids(picker)).toEqual(ids(legacyPicker));
      element(legacyPicker, '[data-exercise-id="push-up"]').click();
      original.detectChanges();
      await until(
        () => !legacyPicker.classList.contains('show-modal'),
        'Angular picker did not dismiss',
      );
      element(picker, '[data-exercise-id="push-up"]').click();
      await until(() => !picker.isConnected, 'Picker did not dismiss after selection');
      expect(host.querySelector(selector('guide'))).toBeNull();
      expect(next.querySelector('.editor-exercise p')?.textContent).toContain('lần');
      expect(content(next, '.editor-exercise p')).toBe(content(editor, '.editor-exercise p'));
      await until(
        () => document.activeElement === next.querySelector('.editor-form h2'),
        'Replacement did not restore focus',
      );

      element(next, '#personal-plan-exercise').click();
      await until(
        () =>
          host
            .querySelector(selector('picker'))
            ?.querySelector<HTMLInputElement>('#eps-search-input')?.value === 'chong day',
        'Reopened picker did not retain the search',
      );
      const reopened = element<HTMLIonModalElement>(host, selector('picker'));
      reopened.animated = false;
      input(reopened, '#eps-search-input', '');
      await until(
        () => ids(reopened).includes(plank.id),
        'Removed exercise did not become eligible',
      );
      element(reopened, '[data-exercise-id="side-plank"]').click();
      await until(() => !reopened.isConnected, 'Picker did not dismiss after adding an exercise');
      const removePlank = () => exerciseAction(next, 'Bỏ Plank nghiêng');
      await until(() => !!removePlank(), 'Remove button did not render');
      removePlank()!.click();
      await until(() => !removePlank(), 'Added exercise did not disappear after removal');

      element(next, 'ion-footer ion-button').click();
      element(editor, 'ion-footer ion-button').click();
      await until(() => writes.length === 1, 'Save command did not start');
      expect(await next.dismiss(undefined, 'backdrop')).toBeFalse();
      finishWrite();
      await until(() => !!next.querySelector('.plan-error'), 'Save failure did not render');
      original.detectChanges();
      expect(writes).toEqual([legacySave.calls.mostRecent().args[1]]);
      expect(content(next, '.plan-error')).toBe(content(editor, '.plan-error'));
    } finally {
      finishWrite();
      overlays.free();
      session.free();
      original.destroy();
      host.remove();
    }
  });

  it('keeps guide and selection modes separate and clears a late modal after account loss', async () => {
    const wasm = (await loadLeptosModule()) as unknown as PlansModule;
    let current = true;
    const dispatch = jasmine.createSpy('dispatch overlay action').and.resolveTo(undefined);
    const overlays = openPlanOverlays(
      wasm,
      { ownerId: 'owner', generation: 'generation', isCurrent: () => current },
      { command: async () => [] },
      dispatch,
    );
    const app = document.createElement('ion-app');
    document.body.append(app);
    const actualCreate = modalController.create.bind(modalController);
    let allowCreation!: () => void;
    const hold = new Promise<void>((resolve) => (allowCreation = resolve));
    const create = spyOn(modalController, 'create').and.callFake(async (options) => {
      await hold;
      return actualCreate({ ...options, animated: false });
    });
    try {
      const pending = overlays.guide(pushup.id, pushup.name);
      expect(create).toHaveBeenCalledTimes(1);
      current = false;
      expect(overlays.overlay()).toBeFalse();
      allowCreation();
      await pending;
      expect(document.querySelector(selector('guide'))).toBeNull();
      expect(dispatch).not.toHaveBeenCalled();

      const next = openPlanOverlays(
        wasm,
        { ownerId: 'next-owner', generation: 'next-generation', isCurrent: () => true },
        { command: async () => [] },
        dispatch,
      );
      await next.guide(pushup.id, pushup.name);
      const guide = element(document, selector('guide'));
      expect(content(guide, '[data-guide-id="push-up"] h2')).toBe(pushup.name);
      element(guide, 'ion-button').click();
      expect(dispatch).toHaveBeenCalledOnceWith('guideClose', undefined);
      next.closeGuide();
      await until(() => !guide.isConnected, 'Guide did not dismiss');
      next.free();

      const host = document.createElement('div');
      app.append(host);
      const state = wasm.openStandaloneFitnessLibrary('owner', 'generation', () => false);
      try {
        const view = wasm.mountFitnessLibraryFrame(host, state.snapshot(), () => undefined);
        try {
          expect(host.querySelector('[data-library-navigation]')).not.toBeNull();
          expect(content(host, 'ion-title')).toBe('Bài tập');
          expect(host.querySelector('.eps-close')).toBeNull();
        } finally {
          view.free();
        }
      } finally {
        state.free();
      }
    } finally {
      allowCreation();
      overlays.free();
      app.remove();
    }
  });
});
