import { loadLeptosModule, type LeptosModule } from '../leptos-module';
import type {
  FoodImageAnalysisItem,
  PhotoMealReviewPortion,
  PhotoMealPortion,
} from '../models/photo-meal';
import type { MealType } from '../models/meal-plan.types';
export interface PhotoDraftView {
  mealType: MealType;
  portions: readonly PhotoMealReviewPortion[];
}
export type PhotoEditField = 'name' | 'grams' | 'included' | 'meal';
export interface PhotoDraftEditor {
  view(binding: string): PhotoDraftView | undefined;
  edit(
    binding: string,
    field: PhotoEditField,
    index: number,
    value: string | number | boolean,
  ): PhotoDraftView | undefined;
  canSave(binding: string): boolean;
  beginSave(
    binding: string,
  ): { mealType: MealType; portions: readonly PhotoMealPortion[] } | undefined;
  retry(binding: string): void;
  free(): void;
}
interface PhotoModule extends LeptosModule {
  openDashboardPhotoDraft?(
    binding: string,
    meal: MealType,
    items: readonly FoodImageAnalysisItem[],
  ): PhotoDraftEditor;
}
export async function openDashboardPhotoDraft(
  binding: string,
  meal: MealType,
  items: readonly FoodImageAnalysisItem[],
): Promise<PhotoDraftEditor | null> {
  const module: PhotoModule | null = await loadLeptosModule().catch(() => null);
  return module?.openDashboardPhotoDraft?.(binding, meal, items) ?? null;
}
