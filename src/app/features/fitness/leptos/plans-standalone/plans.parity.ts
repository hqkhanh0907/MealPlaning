import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import WorkoutPlans from '../../plans/workout-plans';
import { WorkoutNavigation } from '../../workout-navigation';
import { FitnessStore } from '../../../../core/stores/fitness.store';
import { AiAvailability } from '../../../../shared/ai-availability';
import { TrainingPlanRepository } from '../../../../core/repositories/training-plan.repository';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { installWorkoutTestElements } from '../standalone/fitness-test-env';
import type { PlansModule } from './types';
beforeAll(installWorkoutTestElements);

const source = {
  id: 'source',
  name: 'Sức mạnh',
  frequency: 3,
  planned_exercises: 1,
  source: 'preset',
  is_active: 1,
  days: [
    {
      id: 'monday',
      name: 'Nâng tạ',
      day_of_week: 1,
      is_rest_day: 0,
      exercises: [
        {
          id: 'item',
          exercise_id: 'side-plank',
          exercise_name: 'Side plank',
          exercise_name_vi: 'Plank nghiêng',
          muscle_group: 'abs',
          category: 'isolation',
          sets: 2,
          reps_min: 30,
          reps_max: 45,
          rest_seconds: 90,
          notes: null,
        },
      ],
    },
    { id: 'rest', name: 'Nghỉ', day_of_week: 2, is_rest_day: 1, exercises: [] },
  ],
};
const other = {
  id: 'second',
  name: 'Giáo án mới',
  frequency: 4,
  planned_exercises: 0,
  source: 'preset',
  is_active: 0,
  description: null,
};
describe('Giáo án through the original Angular screen and signed Rust controller', () => {
  it('shows the same week and lazy manual catalogue, preserving selection, read-only preview and explicit activation', async () => {
    const nav = jasmine.createSpyObj('navigation', ['back', 'today', 'session']);
    const angularSelect = jasmine.createSpy('change plan');
    TestBed.configureTestingModule({
      imports: [WorkoutPlans],
      providers: [
        provideIonicAngular(),
        { provide: WorkoutNavigation, useValue: nav },
        { provide: AiAvailability, useValue: { textIssue: signal(null) } },
        { provide: TrainingPlanRepository, useValue: { getPlanDays: async () => source.days } },
        {
          provide: FitnessStore,
          useValue: {
            activePlan: signal(source),
            plans: signal([source, other]),
            activeSession: signal(null),
            loading: signal(false),
            aiPlanLoading: signal(false),
            progress: signal({}),
            errorMessage: signal(null),
            successMessage: signal(null),
            pendingAiPlan: signal(null),
            activatePlan: angularSelect,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(WorkoutPlans);
    fixture.detectChanges();
    const legacy = fixture.nativeElement as HTMLElement;
    const wasm = (await loadLeptosModule()) as unknown as PlansModule;
    expect(typeof wasm.openStandaloneFitnessPlans).toBe('function');
    const calls: string[] = [],
      writes: string[] = [];
    const ctl = wasm.openStandaloneFitnessPlans('owner', 'generation', (name, arg) => {
      if (name === 'current') return true;
      if (name === 'clock') return { date: '2026-11-29', iso: '2026-11-29T01:00:00Z' };
      if (name === 'purpose') return 'Giữ thân người ổn định.';
      if (name === 'command') {
        const cmd = arg as { op: string; id?: string };
        calls.push(cmd.op);
        switch (cmd.op) {
          case 'fitnessPlans':
            return { plans: [source, other], activePlan: source };
          case 'fitnessPlanDays':
            return source.days;
          case 'fitnessHome':
            return {
              active: null,
              day: null,
              plan: true,
              exercises: [],
              defaultPlace: null,
              last: [],
            };
          case 'fitnessHistoryTrend':
            return { stats: {}, weeks: [] };
          case 'activateFitnessPlan':
            writes.push(cmd.id!);
            return null;
        }
      }
      return null;
    });
    const host = document.createElement('div');
    host.className = 'ion-page';
    document.body.append(host);
    const list = (p: HTMLElement, selector: string): (string | undefined)[] =>
      Array.from(p.querySelectorAll(selector), (n) => n.textContent?.trim());
    try {
      ctl.attach(host);
      await ctl.enter('2026-11-29');
      expect(list(host, '.active-plan-card h2')).toEqual(list(legacy, '.active-plan-card h2'));
      expect(calls).not.toContain('fitnessPlanDays');
      legacy.querySelector<HTMLButtonElement>('.week-day')!.click();
      fixture.detectChanges();
      await ctl.action('day', 'monday');
      expect(list(host, '.planned-exercise strong')).toEqual(
        list(legacy, '.planned-exercise strong'),
      );
      expect(host.querySelector('.planned-exercise')?.textContent).toContain('giây');
      legacy.querySelector<HTMLElement>('[data-testid=manual-plans]')!.click();
      fixture.detectChanges();
      await ctl.action('manual');
      expect(list(host, '.plan-card strong')).toEqual(list(legacy, '.plan-card strong'));
      expect(calls).not.toContain('fitnessPlanDays');
      await ctl.action('detail', 'second');
      expect(calls.filter((x) => x === 'fitnessPlanDays')).toEqual(['fitnessPlanDays']);
      await ctl.action('detail', 'second');
      expect(writes).toEqual([]);
      legacy.querySelector<HTMLElement>('.plan-card:last-child ion-button')!.click();
      await ctl.action('activate', 'second');
      expect(writes).toEqual(['second']);
      expect(angularSelect).toHaveBeenCalledOnceWith('second');
    } finally {
      ctl.free();
      host.remove();
      fixture.destroy();
    }
  });
});
