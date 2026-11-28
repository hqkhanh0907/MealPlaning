import { loadLeptosModule } from '../leptos-module';
import {
  type FoodImageAnalysisItem,
  type PhotoMealReviewPortion,
  type PhotoMealPortion,
} from '../models/photo-meal';
import type { MealType } from '../models/meal-plan.types';
interface View {
  mealType: MealType;
  portions: PhotoMealReviewPortion[];
}
interface Editor {
  view(binding: string): View | undefined;
  edit(binding: string, field: string, index: number, value: unknown): View | undefined;
  canSave(binding: string): boolean;
  beginSave(binding: string): { mealType: MealType; portions: PhotoMealPortion[] } | undefined;
  retry(binding: string): void;
  free(): void;
}
type Open = (binding: string, meal: MealType, items: FoodImageAnalysisItem[]) => Editor;
const item: FoodImageAnalysisItem = {
  name: ' Bún ',
  estimatedGrams: 80,
  calories: 140,
  protein: 3,
  carbs: 22,
  fat: 2,
  fiber: 1,
  confidence: 'medium',
  warning: null,
};
const binding = 'account-a:g1';
describe('Dashboard photo draft through production Rust WASM', () => {
  let open: Open;
  beforeAll(async () => {
    const m = await loadLeptosModule();
    open = (m as typeof m & { openDashboardPhotoDraft: Open }).openDashboardPhotoDraft;
    expect(typeof open).toBe('function');
  });
  it('keeps original analysis, raw edits and non-finite values while trimming only included rows for save', () => {
    const second = { ...item, name: 'Tàu hũ', warning: 'kiểm tra' };
    const original = [{ ...item }, second];
    const e = open(binding, 'lunch', original);
    try {
      const base = e.view(binding)!;
      expect(base.portions.map((p) => p.grams)).toEqual([80, 80]);
      e.edit(binding, 'name', 0, '\uFEFF Gỏi 😀  \u00A0');
      e.edit(binding, 'grams', 0, 125.75);
      e.edit(binding, 'included', 1, false);
      e.edit(binding, 'grams', 1, Infinity);
      e.edit(binding, 'meal', 0, 'snack');
      expect(base.portions[0].item.name).toBe(' Bún ');
      expect(original).toEqual([item, second]);
      expect(e.view(binding)!.mealType).toBe('snack');
      expect(e.view(binding)!.portions[1].grams).toBe(Infinity);
      expect(e.canSave(binding)).toBeTrue();
      const portions = e.beginSave(binding)!;
      expect(portions).toEqual({
        mealType: 'snack',
        portions: [{ grams: 125.75, item: { ...item, name: 'Gỏi 😀' } }],
      });
      expect(e.canSave(binding)).toBeFalse();
      expect(e.edit(binding, 'name', 0, 'khác')).toBeUndefined();
      expect(e.beginSave(binding)).toBeUndefined();
      e.retry(binding);
      expect(e.canSave(binding)).toBeTrue();
      expect(e.beginSave(binding)).toEqual(portions);
    } finally {
      e.free();
    }
  });
  it('protects the original binding and preserves distinct UTF-16 or gram boundary cases', () => {
    const e = open(binding, 'dinner', [item]);
    try {
      for (const other of ['account-a:g2', 'account-b:g1', '']) {
        expect(e.view(other)).toBeUndefined();
        expect(e.edit(other, 'name', 0, 'leak')).toBeUndefined();
        expect(e.beginSave(other)).toBeUndefined();
        expect(e.canSave(other)).toBeFalse();
      }
      for (const invalidIndex of [-1, 0.5, 1, Infinity, NaN])
        expect(e.edit(binding, 'name', invalidIndex, 'oops')).toBeUndefined();
      for (const [s, valid] of [
        ['😀'.repeat(40), true],
        ['😀'.repeat(40) + 'a', false],
        ['  \uFEFF', false],
        ['\u0085', true],
      ] as const) {
        e.edit(binding, 'name', 0, s);
        expect(e.canSave(binding)).toBe(valid);
      }
      e.edit(binding, 'name', 0, 'a');
      for (const [n, valid] of [
        [NaN, false],
        [-0, false],
        [-1, false],
        [Infinity, false],
        [0.001, true],
        [2000, true],
        [2000.01, false],
      ] as const) {
        e.edit(binding, 'grams', 0, n);
        expect(Object.is(e.view(binding)!.portions[0].grams, n)).toBeTrue();
        expect(e.canSave(binding)).toBe(valid);
      }
      e.edit(binding, 'grams', 0, 100);
      e.edit(binding, 'included', 0, false);
      expect(e.canSave(binding)).toBeFalse();
    } finally {
      e.free();
    }
  });
});
