import { inject, Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { RecipeData, recipeLinks, type RecipeQuery } from '../account/recipe-data';
import { v4 as uuidv4 } from 'uuid';
import type { DishIngredientModel, DishListItem, DishModel } from '../models/management.model';
import type { DishSource, DishType, MealTag } from '../models/management.types';
import { Database } from '../services/database/database';
import { DISH_PER_SERVING } from './dish-per-serving.sql';
import {
  DishIngredientRepository,
  type CreateDishIngredientInput,
} from './dish-ingredient.repository';

export type { DishListItem } from '../models/management.model';

export interface DishWithIngredients extends DishListItem {
  ingredients: DishIngredientModel[];
}

export interface CreateDishInput {
  name: string;
  description: string | null;
  type: DishType;
  source: DishSource;
  servings: number;
  image_url: string | null;
  meal_tag?: MealTag | null;
}

@Injectable({ providedIn: 'root' })
export class DishRepository {
  private readonly db = inject(Database);
  private readonly dishIngredientRepository = inject(DishIngredientRepository);
  private readonly native = Capacitor.getPlatform() === 'android' ? inject(RecipeData) : null;

  private read<T>(command: RecipeQuery, local: () => Promise<T>): Promise<T> {
    return this.native ? this.native.read(this.db, command, local) : local();
  }

  async list(): Promise<DishListItem[]> {
    return this.read({ op: 'listDishes' }, () =>
      this.db.query<DishListItem>(
        `SELECT * FROM ${DISH_PER_SERVING} ORDER BY name COLLATE NOCASE ASC`,
      ),
    );
  }

  async searchByName(query: string): Promise<DishListItem[]> {
    return this.read({ op: 'searchDishes', query }, () =>
      this.db.query<DishListItem>(
        `SELECT * FROM ${DISH_PER_SERVING} WHERE name LIKE ? ORDER BY name COLLATE NOCASE ASC`,
        [`%${query}%`],
      ),
    );
  }

  /**
   * Exact case-insensitive name lookup (TRIM both sides). Returns first match
   * or `null`. Used by AI autofill pre-check to block creating a dish whose
   * name already exists. NOTE: only normalizes case + edge whitespace; does
   * NOT strip diacritics ("Phở" vs "Pho" stays distinct).
   */
  async findByNormalizedName(name: string): Promise<DishListItem | null> {
    const trimmed = name.trim();
    if (!trimmed) {
      return null;
    }
    return this.read({ op: 'findDishByName', name: trimmed }, () =>
      this.db.getOne<DishListItem>(
        `SELECT * FROM ${DISH_PER_SERVING} WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1`,
        [trimmed],
      ),
    );
  }

  async getById(id: string): Promise<DishWithIngredients | null> {
    return this.read({ op: 'getRecipe', id }, () => this.getLocal(id));
  }

  private async getLocal(id: string): Promise<DishWithIngredients | null> {
    const dish = await this.db.getOne<DishListItem>(
      `SELECT * FROM ${DISH_PER_SERVING} WHERE id = ?`,
      [id],
    );
    if (!dish) {
      return null;
    }

    const ingredients = await this.dishIngredientRepository.listByDish(id);
    return {
      ...dish,
      ingredients,
    };
  }

  async insert(
    data: CreateDishInput,
    ingredients: CreateDishIngredientInput[],
    dishId: string = uuidv4(),
  ): Promise<DishWithIngredients> {
    if (ingredients.length === 0) {
      throw new Error('Dish must contain at least one ingredient.');
    }

    const guard = this.native?.guard();
    const insert = () =>
      this.db.withTransaction(async () => {
        await this.db.execute(
          `INSERT INTO dish (
          id, name, description, type, source, servings, image_url, meal_tag
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            dishId,
            data.name,
            data.description,
            data.type,
            data.source,
            data.servings,
            data.image_url,
            data.meal_tag ?? null,
          ],
        );

        await this.dishIngredientRepository.bulkInsert(dishId, ingredients);
      });

    if (this.native)
      await this.native.write(
        this.db,
        { op: 'insertRecipe', id: dishId, data, items: recipeLinks(ingredients) },
        insert,
      );
    else await insert();
    guard?.();
    return (await this.getById(dishId)) as DishWithIngredients;
  }

  async update(
    id: string,
    data: CreateDishInput,
    ingredients: CreateDishIngredientInput[],
  ): Promise<DishWithIngredients> {
    if (ingredients.length === 0) {
      throw new Error('Dish must contain at least one ingredient.');
    }

    const guard = this.native?.guard();
    const local = () => this.updateLocal(id, data, ingredients);
    if (this.native)
      await this.native.write(
        this.db,
        { op: 'updateRecipe', id, data, items: recipeLinks(ingredients) },
        local,
      );
    else await local();
    guard?.();
    return (await this.getById(id)) as DishWithIngredients;
  }

  private async updateLocal(
    id: string,
    data: CreateDishInput,
    ingredients: CreateDishIngredientInput[],
  ): Promise<void> {
    const existing = await this.db.getOne<DishModel>('SELECT * FROM dish WHERE id = ?', [id]);
    if (!existing) {
      throw new Error(`Dish '${id}' not found.`);
    }

    const nextSource: DishSource = existing.source === 'db' ? 'custom' : existing.source;

    await this.db.withTransaction(async () => {
      await this.db.execute(
        `UPDATE dish
         SET name = ?, description = ?, type = ?, source = ?, servings = ?, image_url = ?, meal_tag = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [
          data.name,
          data.description,
          data.type,
          nextSource,
          data.servings,
          data.image_url,
          data.meal_tag ?? null,
          id,
        ],
      );

      await this.dishIngredientRepository.deleteByDish(id);
      await this.dishIngredientRepository.bulkInsert(id, ingredients);
    });
  }

  async delete(id: string): Promise<void> {
    const local = () => this.db.execute('DELETE FROM dish WHERE id = ?', [id]);
    if (this.native) await this.native.write(this.db, { op: 'deleteRecipe', id }, local);
    else await local();
  }

  /**
   * Returns all dishes that contain the given ingredient. Used by the
   * "Đang dùng trong N món" sheet on the ingredient-edit page so the user
   * can see which dishes will be affected before deleting/editing the
   * ingredient. Sorted by dish name ASC.
   */
  async findDishesUsingIngredient(ingredientId: string): Promise<DishListItem[]> {
    return this.read({ op: 'dishesUsingIngredient', id: ingredientId }, () =>
      this.db.query<DishListItem>(
        `SELECT DISTINCT d.*
       FROM ${DISH_PER_SERVING} d
       INNER JOIN dish_ingredient di ON di.dish_id = d.id
       WHERE di.ingredient_id = ?
       ORDER BY d.name COLLATE NOCASE ASC`,
        [ingredientId],
      ),
    );
  }

  async countReferences(id: string): Promise<number> {
    return this.read({ op: 'countPlannedDishReferences', id }, async () => {
      const row = await this.db.getOne<{ ref_count: number }>(
        'SELECT COUNT(*) AS ref_count FROM planned_dish WHERE dish_id = ?',
        [id],
      );
      return row?.ref_count ?? 0;
    });
  }
}
