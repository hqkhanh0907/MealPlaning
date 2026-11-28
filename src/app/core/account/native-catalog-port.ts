import { registerPlugin } from '@capacitor/core';
import type { DataPort } from './bound-data';
import type { CatalogMutation } from './catalog-write';
import type { RecipeMutation, RecipeQuery } from './recipe-data';
export interface ApplyRecipeIngredients {
  op: 'applyRecipeIngredients';
  items: readonly (
    | { id: string; grams: number }
    | {
        newId: string;
        grams: number;
        new: {
          name: string;
          category: string;
          caloriesPer100g: number;
          proteinPer100g: number;
          carbsPer100g: number;
          fatPer100g: number;
          fiberPer100g: number;
        };
      }
  )[];
}
export type CatalogDataCommand =
  | CatalogMutation
  | RecipeMutation
  | RecipeQuery
  | ApplyRecipeIngredients;
export const nativeCatalogPort = registerPlugin<DataPort<CatalogDataCommand>>('MealPlanCatalog');
