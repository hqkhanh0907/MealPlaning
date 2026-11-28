import { BrowserPlatformLocation, PlatformLocation } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, withHashLocation } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { AccountSession, type AccountIdentity } from '../../../core/account/account-session';
import { NATIVE_CALENDAR_READ } from '../../../core/account/calendar-read';
import { takeCalendarEntry } from '../../../core/account/calendar-navigation';
import { MEAL_LOG_PORT } from '../../../core/account/meal-log-data';
import { loadLeptosModule } from '../../../core/leptos-module';
import { DayPlanRepository } from '../../../core/repositories/day-plan.repository';
import { MealPlanAi } from '../../../core/services/ai/meal-plan-ai';
import { MenuSuggestionAi } from '../../../core/services/ai/menu-suggestion-ai';
import { Database } from '../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../core/services/database/__test__/create-test-database';
import { CalendarStore } from '../../../core/stores/calendar.store';
import { DashboardStore } from '../../../core/stores/dashboard.store';
import { LocalDay } from '../../../core/stores/local-day';
import { NetworkStore } from '../../../core/stores/network.store';
import { AiAvailability } from '../../../shared/ai-availability';
import DashboardPage from '../../dashboard/dashboard.page';
import CalendarPage from '../calendar.page';
import LeptosCalendarPage from './calendar.page';

const startDate = '2026-11-28';
const target = {
  date: '2026-11-29',
  mealType: 'lunch' as const,
  plannedDishId: 'pending-navigation-dish',
};
const selector = '[data-meal="lunch"] [data-planned-dish-action="pending-navigation-dish"]';
const before = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
const after = { id: 'bbbbbbbbbbbbbbb', username: 'binh', name: 'Bình' };
const delay = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));
function gate(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
async function renderUntil(
  fixture: ComponentFixture<CalendarPage>,
  predicate: () => boolean,
): Promise<void> {
  const until = performance.now() + 3500;
  while (!predicate()) {
    if (performance.now() > until)
      throw Error(
        'Calendar did not reach the requested view: ' + fixture.nativeElement.textContent,
      );
    fixture.detectChanges();
    await delay();
  }
  fixture.detectChanges();
}

for (const [name, component] of [
  ['Angular', CalendarPage],
  ['Leptos', LeptosCalendarPage],
] as const) {
  describe(name + ' Calendar receives Dashboard navigation', () => {
    const owner = signal<AccountIdentity | null>(before),
      generation = signal('one');
    const binding = (): string | null =>
      owner() ? JSON.stringify([owner()!.id, generation()]) : null;
    const photoDraft = signal<{ date: string } | null>(null);
    let permit = true,
      fixture: ComponentFixture<CalendarPage>,
      dashboard: DashboardPage,
      router: Router,
      store: CalendarStore;
    let previousUrl: string, previousState: unknown;
    const discardPhoto = (): void => photoDraft.set(null);
    beforeEach(async () => {
      previousUrl = location.href;
      previousState = history.state;
      permit = true;
      owner.set(before);
      generation.set('one');
      photoDraft.set(null);
      const db = await createTestDatabase();
      await db.execute(
        "INSERT INTO dish(id,name,type,source) VALUES('nav-recipe','Cơm thử điều hướng','ingredient_based','custom')",
      );
      await db.execute(
        "INSERT INTO day_plan(id,date,target_calories,target_protein) VALUES('nav-d1',?,0,0),('nav-d2',?,0,0)",
        [startDate, target.date],
      );
      await db.execute(
        "INSERT INTO meal_slot(id,day_plan_id,meal_type,position) VALUES('nav-slot','nav-d2','lunch',1)",
      );
      await db.execute(
        "INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings,is_completed) VALUES(?,'nav-slot','nav-recipe',1,0)",
        [target.plannedDishId],
      );
      spyOn(Capacitor, 'getPlatform').and.returnValue('android');
      await TestBed.configureTestingModule({
        imports: [component],
        providers: [
          provideIonicAngular(),
          provideRouter(
            [
              { path: 'tabs/dashboard', children: [] },
              { path: 'tabs/calendar', component, canActivate: [() => permit] },
            ],
            withHashLocation(),
          ),
          { provide: PlatformLocation, useClass: BrowserPlatformLocation },
          {
            provide: AccountSession,
            useValue: { current: owner, dataBinding: binding, nativeGeneration: generation },
          },
          { provide: Database, useValue: db },
          { provide: NATIVE_CALENDAR_READ, useValue: async () => null },
          {
            provide: MEAL_LOG_PORT,
            useValue: {
              binding: async () => {
                throw { code: 'UNIMPLEMENTED' };
              },
            },
          },
          {
            provide: DashboardStore,
            useValue: {
              todayIso: signal(target.date),
              photoDraft,
              photoSaving: signal(false),
              discardPhoto,
            },
          },
          { provide: NetworkStore, useValue: { online: signal(false) } },
          { provide: AiAvailability, useValue: { textIssue: signal('Dữ liệu thử') } },
          { provide: MealPlanAi, useValue: {} },
          { provide: MenuSuggestionAi, useValue: {} },
        ],
      }).compileComponents();
      const module = await loadLeptosModule();
      expect('putCalendarEntry' in module).toBeTrue();
      TestBed.inject(LocalDay).iso.set(startDate);
      router = TestBed.inject(Router);
      expect(await router.navigateByUrl('/tabs/dashboard', { replaceUrl: true })).toBeTrue();
      store = TestBed.inject(CalendarStore);
      dashboard = TestBed.runInInjectionContext(() => new DashboardPage());
      fixture = TestBed.createComponent<CalendarPage>(component);
      fixture.detectChanges();
      await renderUntil(fixture, () => store.dayPlan()?.date === startDate);
    });
    afterEach(() => {
      fixture?.destroy();
      router?.dispose();
      history.replaceState(previousState, '', previousUrl);
      teardownTestDatabase();
    });

    it('puts only a token in Router history and opens the meal picker once', async () => {
      await dashboard.addMeal();
      expect(router.url).toBe('/tabs/calendar');
      const state = history.state;
      expect(Object.keys(state).filter((k) => k !== 'navigationId' && !k.startsWith('ɵ'))).toEqual([
        'healthmateCalendarEntry',
      ]);
      expect(state.healthmateCalendarEntry).toMatch(/^[0-9a-f-]{36}$/);
      expect(JSON.stringify(state)).not.toContain(target.date);
      expect(store.addMealForDate()).toBeNull();
      const page = fixture.componentInstance;
      page.ionViewWillEnter();
      fixture.detectChanges();
      expect(store.currentDate()).toBe(target.date);
      expect(page.choosingNewMeal()).toBeTrue();
      expect(fixture.nativeElement.querySelector('[aria-label="Đóng chọn bữa"]')).not.toBeNull();
      page.choosingNewMeal.set(false);
      page.ionViewWillEnter();
      expect(page.choosingNewMeal()).toBeFalse();
      expect(takeCalendarEntry(binding(), state)).toBeNull();
    });

    const focusCases = ['same session', 'new owner', 'new sign-in'] as const;
    for (const change of focusCases) {
      it('handles a delayed SQLite row for ' + change, async () => {
        const pending = gate(),
          reached = gate();
        const repo = TestBed.inject(DayPlanRepository),
          read = repo.findByDate.bind(repo);
        spyOn(repo, 'findByDate').and.callFake(async (date) => {
          const plan = await read(date);
          if (date === target.date) {
            reached.release();
            await pending.promise;
          }
          return plan;
        });
        const click = new MouseEvent('click', { cancelable: true });
        await dashboard.openPendingMeal(click, target);
        expect(click.defaultPrevented).toBeTrue();
        expect(store.pendingMealNavigation()).toBeNull();
        const state = history.state;
        const page = fixture.componentInstance;
        page.ionViewWillEnter();
        page.ionViewDidEnter();
        fixture.detectChanges();
        await reached.promise;
        expect(fixture.nativeElement.querySelector(selector)).toBeNull();
        if (change === 'new owner') owner.set(after);
        if (change === 'new sign-in') generation.set('two');
        pending.release();
        await renderUntil(fixture, () => !!fixture.nativeElement.querySelector(selector));
        const action = fixture.nativeElement.querySelector(selector);
        if (change === 'same session') {
          await renderUntil(fixture, () => document.activeElement === action);
        } else {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          expect(document.activeElement).not.toBe(action);
        }
        expect(takeCalendarEntry(binding(), state)).toBeNull();
      });
    }
    it('discards a stale token and keeps the next owner’s calendar date', async () => {
      await dashboard.addMeal();
      const state = history.state;
      generation.set('new');
      fixture.componentInstance.ionViewWillEnter();
      expect(store.currentDate()).toBe(startDate);
      expect(fixture.componentInstance.choosingNewMeal()).toBeFalse();
      generation.set('one');
      expect(takeCalendarEntry(binding(), state)).toBeNull();
    });
    it('leaves the newer request intact when an older history entry is revisited', async () => {
      await dashboard.addMeal();
      const old = history.state;
      await router.navigateByUrl('/tabs/dashboard');
      await dashboard.openPendingMeal(new MouseEvent('click', { cancelable: true }), target);
      const fresh = history.state;
      expect(fresh.healthmateCalendarEntry).not.toBe(old.healthmateCalendarEntry);
      expect(takeCalendarEntry(binding(), old)).toBeNull();
      fixture.componentInstance.ionViewWillEnter();
      fixture.componentInstance.ionViewDidEnter();
      await renderUntil(
        fixture,
        () =>
          document.activeElement?.getAttribute('data-planned-dish-action') === target.plannedDishId,
      );
      expect(fixture.componentInstance.choosingNewMeal()).toBeFalse();
      expect(takeCalendarEntry(binding(), fresh)).toBeNull();
    });
    it('keeps the photo draft if the router guard declines navigation', async () => {
      const draft = { date: target.date };
      photoDraft.set(draft);
      permit = false;
      const navigate = spyOn(router, 'navigate').and.callThrough();
      await dashboard.enterPhotoMealManually();
      expect(photoDraft()).toBe(draft);
      expect(router.url).toBe('/tabs/dashboard');
      const state = navigate.calls.mostRecent().args[1]?.state;
      expect(state?.['healthmateCalendarEntry']).toBeTruthy();
      expect(takeCalendarEntry(binding(), state)).toBeNull();
    });
  });
}
