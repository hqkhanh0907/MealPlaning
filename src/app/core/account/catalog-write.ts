import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import type {
  CreateIngredientInput,
  UpdateIngredientInput,
} from '../repositories/ingredient.repository';
import type { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { writeAccountData, type DataPort } from './bound-data';
import type { RecipeMutation, RecipeQuery } from './recipe-data';

export type CatalogMutation =
  | { op: 'insertIngredient'; id: string; data: CreateIngredientInput }
  | { op: 'updateIngredient'; id: string; data: UpdateIngredientInput }
  | { op: 'deleteIngredient'; id: string };

type CatalogCommand = CatalogMutation | RecipeMutation | RecipeQuery;
const plugin = registerPlugin<DataPort<CatalogCommand>>('MealPlanCatalog');
export const CATALOG_WRITE_PORT = new InjectionToken<DataPort<CatalogCommand>>('MealPlanCatalog', {
  providedIn: 'root',
  factory: () => ({
    binding: (request) => plugin.binding(request),
    apply: (request) => plugin.apply(request),
  }),
});

@Injectable({ providedIn: 'root' })
export class CatalogWrite {
  private readonly session = inject(AccountSession);
  private readonly port = inject(CATALOG_WRITE_PORT);

  run<T>(db: Database, command: CatalogMutation, local: () => Promise<T>): Promise<T> {
    return writeAccountData(
      this.session,
      db,
      this.port,
      'catalog',
      command,
      local,
      command.op === 'insertIngredient' ? 'binding' : 'empty-receipt',
    );
  }
}
