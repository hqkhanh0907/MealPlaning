import { loadLeptosModule } from '../../../../core/leptos-module';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';
import {
  buildDishAutofillPrompt,
  DISH_AUTOFILL_SYSTEM_INSTRUCTION,
} from '../../../../core/services/ai/prompts/dish-autofill.prompt';
interface Effect {
  op: string;
  token: number;
  value?: Record<string, unknown>;
  id?: string;
}
interface Controller {
  action(type: string, value: string): string;
  finish(token: number, ok: boolean, json: string): string;
  snapshot(): string;
  free(): void;
}
interface Row {
  id: string;
  name: string;
  grams: number;
}
interface View {
  rows: Row[];
  overlay: { kind: string; rows?: { kind: string; suggestedMatchId?: string }[] };
  dirty: boolean;
  errors: string[];
}
const tofu = {
  id: 'tofu',
  name: 'Đậu phụ',
  category: 'Đậu & Hạt',
  calories: 100,
  protein: 10,
  carbs: 7,
  fat: 3,
  fiber: 1,
};
const raw = (name: string): Record<string, string | number> => ({
  name,
  gram_weight: 50,
  category: 'Đậu & Hạt',
  calories_per_100g: 100,
  protein_per_100g: 10,
  carbs_per_100g: 7,
  fat_per_100g: 3,
  fiber_per_100g: 1,
  confidence: 'medium',
});
async function editor(id?: string): Promise<{
  act(k: string, v?: string): Effect[];
  finish(e: Effect, result: unknown): Effect[];
  view(): View;
  close(): void;
}> {
  const m = await loadLeptosModule();
  if (!('openRecipeEditor' in m) || typeof m.openRecipeEditor !== 'function')
    throw Error('Missing independent recipe editor');
  const s = m.openRecipeEditor(
    JSON.stringify({
      id: id ?? null,
      aiEntry: true,
      categories: INGREDIENT_CATEGORIES,
      target: 2000,
    }),
  ) as Controller;
  return {
    act: (k: string, v = '') => JSON.parse(s.action(k, v)) as Effect[],
    finish: (e: Effect, v: unknown) =>
      JSON.parse(s.finish(e.token, true, JSON.stringify(v))) as Effect[],
    view: () => JSON.parse(s.snapshot()) as View,
    close: () => s.free(),
  };
}
describe('Independent recipe editor', () => {
  it('keeps the unsaved gram value when cancelling external navigation', async () => {
    const f = await editor();
    try {
      f.finish(f.act('enter').find((e) => e.op === 'options')!, { all: [tofu], recent: [] });
      f.finish(f.act('addItem')[0], { all: [tofu], recent: [] });
      f.act('selectIngredient', 'tofu');
      f.act('grams', '72');
      f.act('leave', '/settings');
      expect(f.view().overlay.kind).toBe('discard');
      f.act('dismiss');
      expect(f.view().overlay.kind).toBe('grams');
      f.act('applyGrams');
      expect(f.view().rows[0]?.grams).toBe(72);
    } finally {
      f.close();
    }
  });
  it('keeps 100g draft uncommitted, persists sorted links only after valid save, and blocks double submission', async () => {
    const f = await editor();
    try {
      f.finish(f.act('enter').find((e) => e.op === 'options')!, { all: [tofu], recent: [tofu] });
      f.act('name', 'Đậu nấu');
      f.act('servings', '2');
      expect(f.act('save').some((e) => e.op === 'save')).toBeFalse();
      f.finish(f.act('addItem')[0], { all: [tofu], recent: [tofu] });
      f.act('selectIngredient', 'tofu');
      expect(f.view().overlay.kind).toBe('grams');
      f.act('dismiss');
      expect(f.view().rows).toEqual([]);
      f.finish(f.act('addItem')[0], { all: [tofu], recent: [] });
      f.act('selectIngredient', 'tofu');
      f.act('grams', '80');
      f.act('applyGrams');
      expect(f.view().rows[0].grams).toBe(80);
      f.act('back');
      expect(f.view().overlay.kind).toBe('discard');
      f.act('dismiss');
      const [save] = f.act('save');
      expect(save.value?.['items']).toEqual([
        { ingredient_id: 'tofu', gram_weight: 80, sort_order: 0 },
      ]);
      expect(f.act('save')).toEqual([]);
      expect(f.finish(save, { id: 'new-dish' }).map((e) => e.op)).toEqual(['changed', 'navigate']);
    } finally {
      f.close();
    }
  });
  it('matches candidates locally and appends AI links only after the explicit apply transaction returns', async () => {
    const f = await editor();
    try {
      f.finish(f.act('enter').find((e) => e.op === 'options')!, { all: [tofu], recent: [] });
      f.act('name', 'Canh');
      const [pre] = f.act('askAi');
      expect(pre.op).toBe('findDish');
      const [req] = f.finish(pre, null);
      expect(req.op).toBe('autofill');
      f.finish(req, { ingredients: [raw('Đậu phụ'), raw('Đậu phuơ'), raw('Cà chua')] });
      expect(f.view().overlay.rows?.map((r) => r.kind)).toEqual([
        'existing',
        'fuzzyConfirm',
        'new',
      ]);
      f.act('accept', '1');
      const [apply] = f.act('applyAi');
      expect(apply.op).toBe('apply');
      expect(f.view().rows).toEqual([]);
      f.finish(apply, {
        dishIngredients: [
          { ingredient_id: 'tofu', gram_weight: 50, sort_order: 0 },
          { ingredient_id: 'tofu', gram_weight: 50, sort_order: 1 },
          { ingredient_id: 'new', gram_weight: 50, sort_order: 2 },
        ],
        createdIngredientIds: ['new'],
      });
      expect(f.view().rows.length).toBe(3);
    } finally {
      f.close();
    }
  });
  it('renders precisely the original dish prompt without transmitting the local catalog', async () => {
    const m = await loadLeptosModule();
    if (!('managementFoodPrompt' in m) || typeof m.managementFoodPrompt !== 'function')
      throw Error('Missing food prompt');
    const dish = ' Canh đậu {{name}} ';
    expect(JSON.parse(m.managementFoodPrompt('dish_autofill', dish))).toEqual({
      prompt: buildDishAutofillPrompt(dish),
      systemInstruction: DISH_AUTOFILL_SYSTEM_INSTRUCTION,
    });
  });
});
