import { AccountSession } from '../../../../core/account/account-session';
import { dashboardDocument, type ResidentDashboard } from '../../../dashboard/leptos/resident';
import type { CalendarPanel } from './panel';
import RetainedCalendarPage from './retained.page';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideIonicAngular, ToastController } from '@ionic/angular/standalone';
import { IngredientStore } from '../../../../core/stores/ingredient.store';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { PlannedDishRepository } from '../../../../core/repositories/planned-dish.repository';
import { shiftIsoDate } from '../../../../core/utils/local-date';
import { CalendarStore } from '../../../../core/stores/calendar.store';
import { DishStore } from '../../../../core/stores/dish.store';
import { NutritionStore } from '../../../../core/stores/nutrition.store';
import { NetworkStore } from '../../../../core/stores/network.store';
import { LocalDay } from '../../../../core/stores/local-day';
import { DayPlanRepository } from '../../../../core/repositories/day-plan.repository';
import { UndoToastQueue } from '../../../../core/services/undo-toast-queue';
import { AiAvailability } from '../../../../shared/ai-availability';
import { MenuSuggestionAi } from '../../../../core/services/ai/menu-suggestion-ai';
import { MealPlanAi } from '../../../../core/services/ai/meal-plan-ai';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { CalendarModule } from './types';
import CalendarPage from '../../calendar.page';
const day = '2026-05-11',
  dish = {
    id: 'p',
    dish_id: 'r',
    meal_slot_id: 's',
    dish_name: 'Cá kho',
    servings: 1,
    is_completed: 0,
    effective_calories: 250,
  };
const plan = {
  id: 'd',
  date: day,
  meal_slots: [
    { id: 's', meal_type: 'lunch', position: 1, planned_dishes: [dish] },
    { id: 't', meal_type: 'dinner', position: 2, planned_dishes: [] },
  ],
};
const nutrients = { calories: 250, protein: 12, carbs: 25, fat: 5, fiber: 1 };
const profile = {
  onboarding_completed: 1,
  fitness_level: 'beginner',
  goal: 'maintain',
  target_calories: 1900,
  target_protein: 120,
  target_carbs: 250,
  target_fat: 60,
};
const ticks = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
interface Result {
  writes: unknown[];
  toasts: string[];
}
async function angularTrace(): Promise<Result> {
  TestBed.resetTestingModule();
  const writes: unknown[] = [],
    toasts: string[] = [],
    receipt = Object.freeze({ id: 'p' });
  const store = {
    currentDate: signal(day),
    currentView: signal('day'),
    weekDays: signal([day]),
    dayPlan: signal(plan),
    pendingMealNavigation: signal(null),
    addMealForDate: signal(null),
    weekData: signal(null),
    copyingYesterday: signal(false),
    yesterdayHint: signal(false),
    markEaten: async (id: string) => {
      writes.push(['mark', id]);
    },
    unmarkEaten: async (id: string) => {
      writes.push(['unmark', id]);
    },
    moveDish: async (id: string, to: string) => {
      writes.push(['move', id, to]);
    },
    deleteDish: async (id: string) => {
      writes.push(['delete', id]);
      return receipt;
    },
    restoreDish: async (ref: object) => {
      writes.push(['restore', ref === receipt]);
    },
  };
  await TestBed.configureTestingModule({
    imports: [CalendarPage],
    providers: [
      provideIonicAngular(),
      provideRouter([]),
      { provide: CalendarStore, useValue: store },
      { provide: DayPlanRepository, useValue: { findByDate: async () => plan } },
      { provide: DishStore, useValue: { dishes: signal([]), loading: signal(false) } },
      {
        provide: NutritionStore,
        useValue: {
          today: signal(nutrients),
          targets: signal(nutrients),
          keyMetric: signal('calories'),
          loading: signal(false),
        },
      },
      { provide: NetworkStore, useValue: { online: signal(false) } },
      { provide: AiAvailability, useValue: { textIssue: signal(null) } },
      { provide: MealPlanAi, useValue: {} },
      { provide: MenuSuggestionAi, useValue: {} },
      {
        provide: ToastController,
        useValue: {
          create: async (options: { message: string }) => {
            toasts.push(options.message);
            return { present: async () => undefined, dismiss: async () => true };
          },
        },
      },
    ],
  }).compileComponents();
  const f = TestBed.createComponent(CalendarPage),
    page = f.componentInstance;
  TestBed.inject(LocalDay).iso.set(day);
  try {
    page.onMarkEaten('p');
    page.onCancel();
    page.onMarkEaten('p');
    await page.onConfirm();
    page.onUnmarkEaten('p');
    await page.onConfirm();
    page.onDishLongPress('p', 'lunch');
    page.onContextAction('move');
    await page.onSlotPicked('dinner');
    page.onDishLongPress('p', 'lunch');
    page.onContextAction('delete');
    await ticks();
    expect(TestBed.inject(UndoToastQueue).activeToast()?.message).toBe('Đã xoá "Cá kho"');
    await page.onUndoTap();
    await ticks();
    return { writes, toasts };
  } finally {
    TestBed.inject(UndoToastQueue).clear();
    f.destroy();
  }
}
describe('Calendar action transcript against CalendarPage', () => {
  it('preserves cancel, mark, unmark, move, delete and FIFO restoration with an opaque receipt', async () => {
    const reference = await angularTrace();
    const wasm = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    const writes: unknown[] = [],
      toasts: string[] = [],
      receipt = Object.freeze({ id: 'p' });
    const host = document.createElement('div');
    document.body.append(host);
    const s = wasm.openStandaloneCalendar(
      'aaaaaaaaaaaaaaa',
      'gen',
      JSON.stringify(profile),
      day,
      (op, value) => {
        if (op === 'identity') return { identity: { id: 'aaaaaaaaaaaaaaa' }, generation: 'gen' };
        if (op === 'day') return plan;
        if (op === 'range') return [plan];
        if (op === 'totals') return nutrients;
        if (op === 'status') return false;
        if (op === 'primary') return 'calories';
        if (op === 'command') {
          const c = value as { op: string; id: string; slotId?: string };
          if (c.op === 'movePlannedDish') writes.push(['move', c.id, c.slotId]);
          else writes.push([c.op === 'markCompleted' ? 'mark' : 'unmark', c.id]);
          return null;
        }
        if (op === 'remove') {
          writes.push(['delete', value]);
          return receipt;
        }
        if (op === 'restore') {
          writes.push(['restore', value === receipt]);
          return null;
        }
        if (op === 'toast') toasts.push(String(value));
        return undefined;
      },
    );
    try {
      s.attach(host);
      await s.enter(null);
      for (const a of [
        { type: 'mark', id: 'p' },
        { type: 'close' },
        { type: 'mark', id: 'p' },
        { type: 'confirm' },
        { type: 'unmark', id: 'p' },
        { type: 'confirm' },
        { type: 'options', id: 'p', meal: 'lunch' },
        { type: 'option', value: 'move' },
        { type: 'slot', meal: 'dinner' },
        { type: 'options', id: 'p', meal: 'lunch' },
        { type: 'option', value: 'delete' },
        { type: 'undo' },
      ])
        await s.action(a);
      expect({ writes, toasts }).toEqual(reference);
    } finally {
      s.free();
      host.remove();
    }
  });
});

describe('CalendarStore and Rust date selection', () => {
  it('follows midnight only for today and clamps repeated navigation and incoming Dashboard dates', async () => {
    TestBed.resetTestingModule();
    const profileSignal = signal(profile);
    await TestBed.configureTestingModule({
      providers: [
        {
          provide: DayPlanRepository,
          useValue: { findByDate: async () => plan, findByDateRange: async () => [plan] },
        },
        { provide: DishStore, useValue: { dishChanged: signal(0) } },
        { provide: ProfileStore, useValue: { profile: profileSignal } },
        { provide: IngredientStore, useValue: { nutritionRevision: signal(0) } },
        { provide: PlannedDishRepository, useValue: {} },
      ],
    }).compileComponents();
    const clock = TestBed.inject(LocalDay),
      old = TestBed.inject(CalendarStore);
    clock.iso.set(day);
    let readDate = day;
    const m = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    const root = document.createElement('div');
    document.body.append(root);
    const s = m.openStandaloneCalendar(
      'aaaaaaaaaaaaaaa',
      'gen',
      JSON.stringify(profile),
      day,
      (op, arg) => {
        switch (op) {
          case 'identity':
            return { identity: { id: 'aaaaaaaaaaaaaaa' }, generation: 'gen' };
          case 'day':
            readDate = String(arg);
            return { ...plan, date: readDate };
          case 'range':
            return [plan];
          case 'totals':
            return nutrients;
          case 'primary':
            return 'calories';
          case 'status':
            return false;
          default:
            return undefined;
        }
      },
    );
    const same = (): void => {
      expect(readDate).toBe(old.currentDate());
    };
    try {
      s.attach(root);
      await s.enter(null);
      same();
      old.setDate(day);
      await s.action({ type: 'weekDay', date: day });
      same();
      clock.iso.set('2026-05-12');
      await s.day('2026-05-12');
      same();
      expect(readDate).toBe('2026-05-12');
      old.setDate('2026-05-07');
      await s.action({ type: 'weekDay', date: '2026-05-07' });
      same();
      clock.iso.set('2026-05-13');
      await s.day('2026-05-13');
      same();
      expect(readDate).toBe('2026-05-07');
      old.setDate('2099-12-21');
      await s.enter({ kind: 'add', date: '2099-12-21' });
      same();
      expect(readDate).toBe('2027-05-13');
      await s.action({ type: 'close' });
      for (let i = 0; i < 3; i++) {
        old.setDate(shiftIsoDate(old.currentDate(), 1));
        await s.action({ type: 'swipe', delta: 1 });
        same();
      }
      old.setDate('1910-01-01');
      await s.enter({
        kind: 'focus',
        target: { date: '1910-01-01', mealType: 'lunch', plannedDishId: 'p' },
      });
      same();
      expect(readDate).toBe('2025-05-13');
      for (let i = 0; i < 2; i++) {
        old.setDate(shiftIsoDate(old.currentDate(), -7));
        await s.action({ type: 'weekNav', delta: -7 });
        same();
      }
    } finally {
      s.free();
      root.remove();
    }
  });
});

describe('returning Calendar inputs', () => {
  it('replays the latest profile and local day before reattaching a retained Calendar', async () => {
    TestBed.resetTestingModule();
    const binding = '["aaaaaaaaaaaaaaa","one"]';
    const activeProfile = signal({ ...profile });
    const snapshots: unknown[] = [];
    const panel = jasmine.createSpyObj<CalendarPanel>('panel', [
      'mount',
      'detach',
      'suspend',
      'refresh',
      'day',
      'online',
      'profile',
      'overlay',
      'back',
      'free',
    ]);
    panel.day.and.resolveTo();
    const lease: ResidentDashboard = {
      binding,
      session: jasmine.createSpyObj('dashboard', ['visible']),
      mount: async () => true,
      leave: () => undefined,
      dispose: () => undefined,
      mountCalendar: async (...args: unknown[]) => {
        const snapshot = args[4];
        snapshots.push(typeof snapshot === 'function' ? snapshot() : null);
        return panel;
      },
    };
    dashboardDocument.resident = lease;
    await TestBed.configureTestingModule({
      imports: [RetainedCalendarPage],
      providers: [
        provideRouter([]),
        { provide: AccountSession, useValue: { dataBinding: () => binding } },
        { provide: ProfileStore, useValue: { profile: activeProfile } },
        { provide: NetworkStore, useValue: { online: signal(true) } },
        { provide: DishStore, useValue: { dishChanged: signal(0) } },
        { provide: IngredientStore, useValue: { nutritionRevision: signal(0) } },
      ],
    }).compileComponents();
    const localDay = TestBed.inject(LocalDay);
    localDay.iso.set(day);
    const fixture = TestBed.createComponent(RetainedCalendarPage);
    try {
      fixture.detectChanges();
      await fixture.whenStable();
      await ticks();
      fixture.componentInstance.ionViewWillLeave();
      activeProfile.set({ ...profile, target_calories: 2350 });
      localDay.iso.set('2026-05-12');
      fixture.detectChanges();
      await ticks();
      fixture.componentInstance.ionViewWillEnter();
      await ticks();
      expect(snapshots.at(-1)).toEqual({
        day: '2026-05-12',
        profile: activeProfile(),
        online: true,
      });
    } finally {
      fixture.destroy();
      dashboardDocument.resident = null;
    }
  });
});
