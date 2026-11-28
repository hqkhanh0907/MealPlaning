import { inject, Injectable } from '@angular/core';
import type { Database } from '../services/database/database';
import type { CreateDishInput } from '../repositories/dish.repository';
import type { CreateDishIngredientInput } from '../repositories/dish-ingredient.repository';
import { AccountSession } from './account-session';
import { accountData, writeAccountData } from './bound-data';
import { CATALOG_WRITE_PORT } from './catalog-write';

export type RecipeQuery =
  | { op: 'listDishes' }
  | { op: 'searchDishes'; query: string }
  | { op: 'findDishByName'; name: string }
  | { op: 'getRecipe' | 'dishesUsingIngredient' | 'countPlannedDishReferences'; id: string };
type RecipeLink = Omit<CreateDishIngredientInput, 'gram_weight'> & { gram_weight: number | string };
export type RecipeMutation =
  | { op: 'deleteRecipe'; id: string }
  | { op: 'insertRecipe' | 'updateRecipe'; id: string; data: CreateDishInput; items: RecipeLink[] };

@Injectable({ providedIn: 'root' })
export class RecipeData {
  private readonly session = inject(AccountSession);
  private readonly port = inject(CATALOG_WRITE_PORT);

  guard(): () => void {
    const expected = this.session.dataBinding();
    const owner = this.session.current();
    if (!expected || !owner) throw Error('Catalog account required.');
    return () => {
      if (this.session.dataBinding() !== expected || this.session.current()?.id !== owner.id)
        throw Error('Catalog account changed.');
    };
  }

  async read<T>(db: Database, command: RecipeQuery, local: () => Promise<T>): Promise<T> {
    const guard = this.guard();
    if (!db.hasActiveTransaction) {
      const expected = this.session.dataBinding();
      const owner = this.session.current();
      const result = await accountData<T, RecipeQuery>(
        () =>
          this.session.dataBinding() === expected && this.session.current()?.id === owner?.id
            ? owner
            : null,
        command,
        this.port,
        'catalog',
        this.session.nativeGeneration(),
      );
      guard();
      if (result.native && !db.hasActiveTransaction) return result.value;
    }
    const value = await local();
    guard();
    return value;
  }

  write(db: Database, command: RecipeMutation, local: () => Promise<void>): Promise<void> {
    return writeAccountData(
      this.session,
      db,
      this.port,
      'catalog',
      command,
      local,
      'empty-receipt',
    );
  }
}

export function recipeLinks(items: CreateDishIngredientInput[]): RecipeLink[] {
  return items.map((item, index) => ({
    ...item,
    sort_order: item.sort_order ?? index,
    gram_weight: Number.isFinite(item.gram_weight) ? item.gram_weight : String(item.gram_weight),
  }));
}
