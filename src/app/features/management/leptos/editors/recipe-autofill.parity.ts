import { TestBed } from '@angular/core/testing';
import { Database } from '../../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';
import { NutritionAi } from '../../../../core/services/ai/nutrition-ai';
import { AiGeneration } from '../../../../core/services/ai/ai-generation';
import { DishStore } from '../../../../core/stores/dish.store';
import type { DishAutofillResponse } from '../../../../core/services/ai/prompts/dish-autofill.prompt';
import { recipeEditorData, type Choice } from './recipe-data';
import type { EditorSession } from './editor-host';

describe('Recipe AI projection and confirmed ingredient transaction', () => {
  afterEach(teardownTestDatabase);
  it('compares the original NutritionAi and DishStore against Rust for exact, fuzzy and duplicate-new ingredients', async () => {
    const before = await createTestDatabase(),
      after = await createTestDatabase();
    const existing = { id: 'a', name: 'Đậu phụ' };
    for (const db of [before, after])
      await db.execute(
        "INSERT INTO ingredient(id,name,category,calories,carbs,protein,fat,fiber) VALUES('a','Đậu phụ','Khác',50,2,3,1,0)",
      );
    const raw: DishAutofillResponse = {
      ingredients: [' ĐẬU   PHỤ ', 'Đậu phuơ', 'Cà chua', 'ca   CHUA'].map((name) => ({
        name,
        gram_weight: 60,
        category: 'rau cu',
        calories_per_100g: 30,
        protein_per_100g: 2,
        carbs_per_100g: 3,
        fat_per_100g: 1,
        fiber_per_100g: 4,
        confidence: 'high',
      })),
    };
    await TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: before },
        { provide: AiGeneration, useValue: { generateText: async () => raw } },
      ],
    }).compileComponents();
    const old = await TestBed.inject(NutritionAi).autofillDish('Canh đậu', [existing]);
    const prior = await TestBed.inject(DishStore).applyAutofillAtomic(old, {
      fuzzyDecisions: new Map([[1, 'accept-suggestion']]),
    });
    const m = await loadLeptosModule();
    if (!('openRecipeEditor' in m) || typeof m.openRecipeEditor !== 'function')
      throw Error('Missing recipe editor');
    const s = m.openRecipeEditor(
      JSON.stringify({ id: null, categories: INGREDIENT_CATEGORIES, target: 0, aiEntry: true }),
    ) as EditorSession;
    const bridge = async (): Promise<never> => {
      throw { code: 'UNIMPLEMENTED' };
    };
    const lease = { ownerId: 'aaaaaaaaaaaaaaa', generation: 'compare', isCurrent: () => true };
    const port = recipeEditorData(lease, {
      authority: async () => ({ ...lease, reason: '' }),
      writer: async () => after,
      catalogRead: bridge,
      catalog: { binding: bridge, apply: bridge },
    });
    const call = (key: string, value = ''): { token: number; value: Choice[] }[] =>
      JSON.parse(s.action(key, value));
    try {
      const [options] = call('enter');
      s.finish(options.token, true, JSON.stringify({ all: [existing], recent: [] }));
      call('name', 'Canh đậu');
      const [check] = call('askAi');
      const [request] = JSON.parse(s.finish(check.token, true, 'null'));
      s.finish(request.token, true, JSON.stringify(raw));
      expect(JSON.parse(s.snapshot()).overlay.rows).toEqual(old.rows);
      call('accept', '1');
      const result = await port.apply(call('applyAi')[0].value);
      const digest = async (
        db: Database,
        links: typeof prior.dishIngredients,
      ): Promise<unknown[]> =>
        Promise.all(
          links.map(async (l) => [
            await db.getOne(
              'SELECT name,category,calories,protein,carbs,fat,fiber,source FROM ingredient WHERE id=?',
              [l.ingredient_id],
            ),
            l.gram_weight,
            l.sort_order,
          ]),
        );
      expect(await digest(after, result.dishIngredients)).toEqual(
        await digest(before, prior.dishIngredients),
      );
      expect(result.createdIngredientIds.length).toBe(1);
      expect(prior.createdIngredientIds.length).toBe(1);
      expect(await after.getOne('SELECT count(*) AS n FROM dish')).toEqual({ n: 0 });
    } finally {
      s.free();
    }
  });
});
