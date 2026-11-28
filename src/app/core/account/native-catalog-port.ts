import { registerPlugin } from '@capacitor/core';
import type { DataPort } from './bound-data';
import type { CatalogMutation } from './catalog-write';
import type { RecipeMutation, RecipeQuery } from './recipe-data';
export type CatalogDataCommand = CatalogMutation | RecipeMutation | RecipeQuery;
export const nativeCatalogPort = registerPlugin<DataPort<CatalogDataCommand>>('MealPlanCatalog');
