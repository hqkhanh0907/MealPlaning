import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { alertController, modalController } from '@ionic/core';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { LocalDay } from '../../../../core/stores/local-day';
import { ConfirmDialog } from '../../../../shared/components/confirm-dialog/confirm-dialog';
import { ConfirmEatModal } from '../../../../shared/components/confirm-eat-modal/confirm-eat-modal';
import { DatePickerModal } from '../../../../shared/components/date-picker-modal/date-picker-modal';
import { DishContextMenuModal } from '../../../../shared/components/dish-context-menu-modal/dish-context-menu-modal';
import { MealSlotPickerModal } from '../../../../shared/components/meal-slot-picker-modal/meal-slot-picker-modal';
import { CalendarSurface, defineCalendarElements } from './surface';
import type { CalendarModule, CalendarSession } from './types';

const today = '2026-05-11';
const owner = 'aaaaaaaaaaaaaaa';
const totals = { calories: 450, protein: 30, carbs: 50, fat: 12, fiber: 5 };
const meal = {
  id: 'dish-a',
  meal_slot_id: 'b',
  dish_id: 'recipe-a',
  dish_name: 'Phở',
  servings: 1,
  sort_order: 0,
  is_completed: 0,
  completed_at: null,
  calories: null,
  protein: null,
  carbs: null,
  fat: null,
  fiber: null,
  effective_calories: 450,
  effective_protein: 30,
  effective_carbs: 50,
  effective_fat: 12,
  effective_fiber: 5,
  created_at: today,
};
const item = {
  id: 'recipe-a',
  name: 'Phở',
  total_calories: 450,
  total_protein: 30,
  total_carbs: 50,
  total_fat: 12,
  total_fiber: 5,
  is_favorite: 0,
};
const profile = {
  onboarding_completed: 1,
  fitness_level: 'beginner',
  goal: 'maintain',
  target_calories: 2000,
  target_protein: 100,
  target_carbs: 250,
  target_fat: 65,
};

async function until(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const limit = performance.now() + 5000;
  while (!(await check())) {
    if (performance.now() >= limit) throw Error('Calendar did not reach ' + label);
    await new Promise<void>((r) => setTimeout(r, 10));
  }
}
function snapshot(root: HTMLElement) {
  const panel = root.querySelector('dialog,[role="alertdialog"]')!;
  const clean = (s: string | null) => s?.replace(/\s+/gu, ' ').trim() ?? null;
  return {
    role: panel.getAttribute('role') ?? panel.tagName.toLowerCase(),
    modal: panel.getAttribute('aria-modal'),
    title: clean(panel.querySelector('h2')?.textContent ?? null),
    paragraphs: Array.from(panel.querySelectorAll('p'), (p) => clean(p.textContent)),
    buttons: Array.from(root.querySelectorAll('button'), (b) => [
      clean(b.textContent),
      b.getAttribute('aria-label'),
      b.getAttribute('aria-pressed'),
      b.disabled,
    ]),
    datetime: Array.from(panel.querySelectorAll('ion-datetime'), (d) => [
      d.locale,
      d.firstDayOfWeek,
      d.min,
      d.max,
      d.value,
    ]),
  };
}

describe('standalone Calendar overlays against the Angular controls', () => {
  let rust: CalendarSession;
  let surface: CalendarSurface;
  let root: HTMLElement;
  let app: HTMLElement;
  let commands: unknown[], messages: string[], dates: string[], routes: string[];
  let failEdit: boolean;
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        ConfirmDialog,
        ConfirmEatModal,
        DatePickerModal,
        DishContextMenuModal,
        MealSlotPickerModal,
      ],
      providers: [provideIonicAngular({ animated: false })],
    }).compileComponents();
    TestBed.inject(LocalDay).iso.set(today);
    defineCalendarElements();
    app = document.createElement('ion-app');
    root = document.createElement('app-leptos-calendar');
    root.dataset['rustStartup'] = 'calendar';
    app.append(root);
    document.body.append(app);
    const m = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    commands = [];
    messages = [];
    dates = [];
    routes = [];
    failEdit = false;
    surface = new CalendarSurface(() => rust);
    rust = m.openStandaloneCalendar(owner, 'one', JSON.stringify(profile), today, (op, v) => {
      switch (op) {
        case 'identity':
          return { identity: { id: owner }, generation: 'one' };
        case 'primary':
          return 'calories';
        case 'status':
          return false;
        case 'totals':
          return totals;
        case 'day': {
          dates.push(v as string);
          return {
            id: 'plan',
            date: v,
            target_calories: 2000,
            meal_slots: [
              {
                id: 'b',
                day_plan_id: 'plan',
                meal_type: 'breakfast',
                position: 0,
                planned_dishes: [
                  meal,
                  { ...meal, id: 'logged', is_completed: 1, completed_at: today },
                ],
              },
              { id: 'l', day_plan_id: 'plan', meal_type: 'lunch', position: 1, planned_dishes: [] },
            ],
          };
        }
        case 'range':
          return [];
        case 'command': {
          commands.push(v);
          if (failEdit) throw Error('SQLite rejected the edit');
          return null;
        }
        case 'catalog':
          return [item];
        case 'recent':
          return [];
        case 'toast':
          messages.push(v as string);
          return;
        case 'openPicker':
          return surface.openPicker(v as { id: number });
        case 'closePicker':
          return surface.closePicker(v as number);
        case 'showServings':
          return surface.showServings(v as { servings: number });
        case 'closeServings':
          return surface.closeServings();
        case 'navigate':
          routes.push(v as string);
          return true;
        case 'setUndoTimer':
        case 'clearUndoTimer':
        case 'focusAfterPaint':
        case 'changed':
        case 'reset':
          return;
        default:
          throw Error('Unexpected Calendar port ' + op);
      }
    });
    rust.attach(root);
    surface.attach(root);
    await rust.enter(null);
  });
  afterEach(async () => {
    for (const control of [alertController, modalController]) {
      const top = await control.getTop();
      if (top) await top.dismiss();
    }
    surface.dispose();
    rust.free();
    app.remove();
  });
  it('registers each navigation and undo glyph before Angular can supply it', async () => {
    const names = ['chevron-down', 'chevron-back', 'chevron-forward', 'close'];
    const registry = (window as Window & { Ionicons?: { map: Map<string, string> } }).Ionicons?.map;
    if (!registry) throw Error('Ionicons did not initialize its registry.');
    const saved = names.map((name) => registry.get(name));
    const host = document.createElement('div');
    app.append(host);
    try {
      names.forEach((name) => registry.delete(name));
      defineCalendarElements();
      for (const name of names) {
        expect(registry.get(name)).withContext(name).toBeTruthy();
        const icon = document.createElement('ion-icon');
        icon.name = name;
        host.append(icon);
      }
      await until(
        () =>
          Array.from(host.children).every(
            (el) => !!el.shadowRoot?.querySelector('svg path,svg line,svg polyline'),
          ),
        'cold icon artwork',
      );
    } finally {
      host.remove();
      names.forEach((name, i) => {
        if (saved[i] !== undefined) registry.set(name, saved[i]!);
        else registry.delete(name);
      });
    }
  });
  function parity<T>(component: Type<T>, options: Record<string, unknown>, selector: string): void {
    const old = TestBed.createComponent(component);
    try {
      for (const [key, value] of Object.entries(options)) old.componentRef.setInput(key, value);
      old.detectChanges();
      expect(snapshot(root.querySelector<HTMLElement>(selector)!)).toEqual(
        snapshot(old.nativeElement),
      );
    } finally {
      old.destroy();
    }
  }
  it('renders the same confirmation, menu and meal choices and cancels without a write', async () => {
    for (const [mode, id] of [
      ['mark', meal.id],
      ['unmark', 'logged'],
    ]) {
      await rust.action({ type: mode, id });
      parity(ConfirmEatModal, { isOpen: true, mode, dishName: 'Phở' }, 'app-confirm-eat-modal');
      await rust.action({ type: 'close' });
    }
    await rust.action({ type: 'copyWeek' });
    parity(
      ConfirmDialog,
      {
        isOpen: true,
        title: 'Sao chép tuần trước?',
        message: 'Món chưa ăn ở các ngày được sao chép sẽ bị thay thế. Món đã ăn được giữ nguyên.',
        cancelLabel: 'Hủy',
        confirmLabel: 'Sao chép',
      },
      'app-confirm-dialog',
    );
    await rust.action({ type: 'close' });
    for (const id of [meal.id, 'logged']) {
      await rust.action({ type: 'options', id, meal: 'breakfast' });
      parity(
        DishContextMenuModal,
        { isOpen: true, dishName: 'Phở', canEditServings: id === meal.id },
        'app-dish-context-menu-modal',
      );
      await rust.action({ type: 'option', value: 'move' });
      parity(
        MealSlotPickerModal,
        { isOpen: true, current: 'breakfast', title: 'Di chuyển sang bữa nào?' },
        'app-meal-slot-picker-modal',
      );
      await rust.action({ type: 'close' });
    }
    await rust.enter({ kind: 'add', date: today });
    parity(
      MealSlotPickerModal,
      { isOpen: true, title: 'Thêm món vào bữa nào?' },
      'app-meal-slot-picker-modal',
    );
    root.querySelector<HTMLButtonElement>('.msp-backdrop__dismiss')!.click();
    await until(() => rust.overlayKind() === '', 'meal dismissal');
    expect(commands).toEqual([]);
  });
  it('keeps a date tentative until confirmation and clamps to the bounds of the old picker', async () => {
    await rust.action({ type: 'datePicker' });
    await until(() => root.querySelector('ion-datetime')?.value === today, 'initial picked date');
    parity(DatePickerModal, { isOpen: true, initialDate: today }, 'app-date-picker-modal');
    const calendar = root.querySelector('ion-datetime')!;
    calendar.dispatchEvent(
      new CustomEvent('ionChange', { detail: { value: '2030-04-05T13:45:00Z' } }),
    );
    expect(dates.at(-1)).toBe(today);
    root.querySelector<HTMLButtonElement>('.dp-btn-cancel')!.click();
    await until(() => rust.overlayKind() === '', 'date dismissal');
    expect(dates.at(-1)).toBe(today);
    await rust.action({ type: 'datePicker' });
    await rust.action({ type: 'dateSelected', date: '2030-04-05T13:45:00Z' });
    await rust.action({ type: 'confirm' });
    expect(dates.at(-1)).toBe('2027-05-11');
    expect(commands).toEqual([]);
  });
  it('keeps the servings alert open on invalid input and errors and writes the fractional retry', async () => {
    await rust.action({ type: 'options', id: meal.id, meal: 'breakfast' });
    await rust.action({ type: 'option', value: 'servings' });
    await until(async () => {
      const top = await alertController.getTop();
      return top?.header === 'Sửa khẩu phần' && !!top.querySelector('input');
    }, 'presented servings alert');
    const alert = (await alertController.getTop())!;
    const input = alert.querySelector<HTMLInputElement>('input')!;
    const save = Array.from(alert.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Lưu khẩu phần'),
    )!;
    const submit = (n: string) => {
      input.value = n;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      save.click();
    };
    expect(input.getAttribute('aria-label')).toBe('Khẩu phần');
    submit('0');
    await until(() => messages.includes('Nhập khẩu phần từ 0,1 đến 20.'), 'serving validation');
    expect(commands).toEqual([]);
    expect(rust.overlayKind()).toBe('servings');
    failEdit = true;
    submit('1.75');
    await until(
      () => messages.includes('Không thể lưu khẩu phần. Vui lòng thử lại.'),
      'write failure',
    );
    expect(rust.overlayKind()).toBe('servings');
    failEdit = false;
    submit('1.75');
    await until(() => rust.overlayKind() === '', 'successful save');
    expect(commands).toEqual(Array(2).fill({ op: 'editServings', id: meal.id, servings: 1.75 }));
  });
  it('retains the serving step when reopening, clears the search, and dismisses before creating a dish', async () => {
    await rust.action({ type: 'add', meal: 'breakfast' });
    const first = (await modalController.getTop())!;
    const increase = first.querySelector<HTMLButtonElement>('button[aria-label="Tăng khẩu phần"]')!;
    increase.click();
    const input = first.querySelector<HTMLInputElement>('.search-input')!;
    input.value = 'Bún';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await rust.action({ type: 'close' });
    await until(() => !first.isConnected, 'first picker dismissed');
    await rust.action({ type: 'add', meal: 'breakfast' });
    const second = (await modalController.getTop())!;
    expect(second.querySelector<HTMLInputElement>('.search-input')?.value).toBe('');
    expect(second.querySelector('.logging-modal__stepper')?.textContent).toContain('1.5');
    await rust.action({ type: 'create' });
    expect(routes).toEqual(['/tabs/management/dish/new']);
    expect(second.isConnected).toBeFalse();
  });
  it('cancels a picker while Ionic is creating its element', async () => {
    const create = modalController.create.bind(modalController);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    spyOn(modalController, 'create').and.callFake(async (options) => {
      await gate;
      return create(options);
    });
    const opening = surface.openPicker({ id: 81 });
    const closing = surface.closePicker(81);
    release();
    await opening;
    expect(await closing).toBeTrue();
    expect(await modalController.getTop()).toBeUndefined();
  });
  it('does not present or call into an expired session when an alert is created late', async () => {
    const create = alertController.create.bind(alertController);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    spyOn(alertController, 'create').and.callFake(async (options) => {
      await gate;
      return create(options);
    });
    const opening = surface.showServings({ servings: 1 });
    surface.dispose();
    release();
    await opening;
    expect(await alertController.getTop()).toBeUndefined();
  });
});
