import { loadLeptosModule } from '../../../../core/leptos-module';
import type { CalendarModule } from './types';
const date = '2026-05-11',
  owner = 'aaaaaaaaaaaaaaa';
const meal = {
  id: 'planned-dish',
  meal_slot_id: 'breakfast-slot',
  dish_id: 'dish',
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
  created_at: date,
};
const plan = {
  id: 'day',
  date,
  meal_slots: [
    {
      id: 'breakfast-slot',
      day_plan_id: 'day',
      meal_type: 'breakfast',
      position: 0,
      created_at: date,
      planned_dishes: [meal],
    },
    {
      id: 'lunch-slot',
      day_plan_id: 'day',
      meal_type: 'lunch',
      position: 1,
      created_at: date,
      planned_dishes: [],
    },
  ],
};
const totals = { calories: 450, protein: 30, carbs: 50, fat: 12, fiber: 5 };
const profile = {
  onboarding_completed: 1,
  fitness_level: 'beginner',
  goal: 'maintain',
  target_calories: 2000,
  target_protein: 100,
  target_carbs: 250,
  target_fat: 65,
};
describe('standalone Calendar opens and executes commands on the real Rust renderer', () => {
  it('keeps dates, cancellation and opaque undo receipts through public actions', async () => {
    const m = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    expect(typeof m.openStandaloneCalendar).toBe('function');
    let generation = 'first';
    const commands: unknown[] = [],
      undo: { key: number }[] = [];
    const receipt = Object.freeze({ key: 47 });
    const root = document.createElement('div');
    document.body.append(root);
    const s = m.openStandaloneCalendar(
      owner,
      generation,
      JSON.stringify(profile),
      date,
      (op, data) => {
        switch (op) {
          case 'identity':
            return { identity: { id: owner }, generation };
          case 'day':
            return plan;
          case 'range':
            return [plan];
          case 'totals':
            return totals;
          case 'status':
            return false;
          case 'primary':
            return 'calories';
          case 'remove':
            commands.push(['remove', data]);
            return receipt;
          case 'restore':
            undo.push(data as typeof receipt);
            return { id: 'restored' };
          case 'command':
            commands.push(data);
            return null;
          case 'toast':
          case 'setUndoTimer':
          case 'clearUndoTimer':
          case 'changed':
          case 'reset':
            return;
          default:
            throw Error(op);
        }
      },
    );
    try {
      s.attach(root);
      await s.enter(null);
      expect(root.querySelector('ion-title')?.textContent).toBe('Lịch ăn');
      expect(root.textContent).toContain('Phở');
      await s.action({ type: 'mark', id: meal.id });
      expect(root.querySelector('[role=alertdialog]')?.textContent).toContain('Phở');
      await s.action({ type: 'close' });
      expect(commands).toEqual([]);
      await s.action({ type: 'mark', id: meal.id });
      await s.action({ type: 'confirm' });
      expect(commands).toEqual([{ op: 'markCompleted', id: meal.id }]);
      await s.action({ type: 'options', id: meal.id, meal: 'breakfast' });
      await s.action({ type: 'option', value: 'delete' });
      expect(root.textContent).toContain('Hoàn tác');
      await s.action({ type: 'undo' });
      expect(undo[0]).toBe(receipt);
      await s.action({ type: 'datePicker' });
      await s.action({ type: 'dateSelected', date: '2026-05-19' });
      await s.action({ type: 'close' });
      await s.action({ type: 'toggleView' });
      expect(root.querySelector('.week-view')).not.toBeNull();
      generation = 'second';
      await expectAsync(s.invalidate()).toBeRejected();
      expect(root.textContent).not.toContain('Phở');
      expect(() => s.attach(root)).toThrow();
    } finally {
      s.free();
      root.remove();
    }
  });
});

describe('Calendar asynchronous proposals and undo', () => {
  it('never replaces the day with stale AI after numerically identical profile targets are replaced', async () => {
    const module = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    const root = document.createElement('div');
    document.body.append(root);
    let release!: (v: unknown) => void, entered!: () => void;
    const asked = new Promise<void>((r) => (entered = r));
    const mutations: unknown[] = [],
      messages: string[] = [];
    const s = module.openStandaloneCalendar(
      owner,
      'first',
      JSON.stringify(profile),
      date,
      (op, data) => {
        switch (op) {
          case 'identity':
            return { identity: { id: owner }, generation: 'first' };
          case 'day':
            return plan;
          case 'range':
            return [plan];
          case 'totals':
            return totals;
          case 'primary':
            return 'calories';
          case 'status':
            return true;
          case 'catalog':
            return [{ id: 'recipe', name: 'Phở' }];
          case 'loggedContext':
            return { logged: totals, loggedMeals: ['lunch'], key: 'same' };
          case 'dayAI':
            entered();
            return new Promise((r) => (release = r));
          case 'command':
            mutations.push(data);
            return 1;
          case 'toast':
            messages.push(String(data));
            return;
          default:
            throw Error(op);
        }
      },
    );
    try {
      s.attach(root);
      await s.enter(null);
      const pending = s.action({ type: 'ai' });
      await asked;
      s.profile(JSON.stringify({ ...profile, target_calories: 1900 }));
      s.profile(JSON.stringify(profile));
      release([{ dishId: 'recipe', mealType: 'dinner', servings: 1, reason: 'thử' }]);
      await pending;
      expect(mutations).toEqual([]);
      expect(messages).toContain('Ngày, mục tiêu hoặc bữa đã ghi đã thay đổi. Hãy tạo lại gợi ý.');
    } finally {
      s.free();
      root.remove();
    }
  });
  it('expires entries independently and restores only the selected live receipt', async () => {
    const m = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    const root = document.createElement('div');
    document.body.append(root);
    const removed: object[] = [],
      restored: object[] = [],
      timers: number[] = [];
    const s = m.openStandaloneCalendar(owner, 'g', JSON.stringify(profile), date, (op, data) => {
      if (op === 'identity') return { identity: { id: owner }, generation: 'g' };
      if (op === 'day') return plan;
      if (op === 'range') return [plan];
      if (op === 'totals') return totals;
      if (op === 'primary') return 'calories';
      if (op === 'status') return false;
      if (op === 'remove') {
        const receipt = {};
        removed.push(receipt);
        return receipt;
      }
      if (op === 'restore') {
        restored.push(data as object);
        return null;
      }
      if (op === 'setUndoTimer') {
        const t = data as { id: number; ms: number };
        expect(t.ms).toBe(8000);
        timers.push(t.id);
      }
      return undefined;
    });
    try {
      s.attach(root);
      await s.enter(null);
      for (let i = 0; i < 2; i++) {
        await s.action({ type: 'options', id: meal.id, meal: 'breakfast' });
        await s.action({ type: 'option', value: 'delete' });
      }
      s.expireUndo(timers[0]);
      await s.action({ type: 'undo' });
      expect(restored.length).toBe(1);
      expect(restored[0]).toBe(removed[1]);
      expect(root.querySelector<HTMLElement>('.undo-toast')?.style.display).toBe('none');
    } finally {
      s.free();
      root.remove();
    }
  });
});

describe('Calendar serving alert ownership', () => {
  it('keeps the new picker when a write from the previous servings alert completes', async () => {
    const module = (await loadLeptosModule()) as Awaited<ReturnType<typeof loadLeptosModule>> &
      CalendarModule;
    let entered!: () => void, complete!: () => void;
    const began = new Promise<void>((r) => (entered = r));
    let changes = 0;
    const root = document.createElement('div');
    document.body.append(root);
    const s = module.openStandaloneCalendar(owner, 'g', JSON.stringify(profile), date, (op) => {
      if (op === 'identity') return { identity: { id: owner }, generation: 'g' };
      if (op === 'day') return plan;
      if (op === 'range') return [plan];
      if (op === 'totals') return totals;
      if (op === 'status') return false;
      if (op === 'primary') return 'calories';
      if (op === 'command') {
        entered();
        return new Promise((r) => (complete = () => r(null)));
      }
      if (op === 'changed') changes++;
      return undefined;
    });
    try {
      s.attach(root);
      await s.enter(null);
      await s.action({ type: 'options', id: meal.id, meal: 'breakfast' });
      await s.action({ type: 'option', value: 'servings' });
      const saving = s.action({ type: 'servingsInput', value: 2.5 });
      await began;
      await s.action({ type: 'close' });
      await s.action({ type: 'datePicker' });
      expect(s.overlayKind()).toBe('date');
      complete();
      await saving;
      expect(s.overlayKind()).toBe('date');
      expect(changes).toBe(1);
      expect(root.querySelector('.dp-dialog')).not.toBeNull();
    } finally {
      s.free();
      root.remove();
    }
  });
});
