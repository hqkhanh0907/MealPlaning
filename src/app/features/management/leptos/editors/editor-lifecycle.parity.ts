import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import { ingredientEditorData } from './ingredient-data';
import { recipeEditorData } from './recipe-data';
import { mountIngredientScreen } from './ingredient';
import type { ManagementPlatform } from '../standalone/data';
import type { IngredientModel } from '../../../../core/models/management.model';
import type { Database } from '../../../../core/services/database/database';

const owner = 'aaaaaaaaaaaaaaa',
  generation = 'form-g1';
const sample = {
  name: 'Đậu',
  category: 'Đậu & Hạt',
  calories: 100,
  protein: 10,
  carbs: 6,
  fat: 2,
  fiber: 4,
  source: 'manual' as const,
};
const row: IngredientModel = { ...sample, id: 'i', created_at: '', updated_at: null };
function bridge(db: Database): ManagementPlatform {
  const missing = async (): Promise<never> => {
    throw { code: 'UNIMPLEMENTED' };
  };
  return {
    writer: async () => db,
    authority: async () => ({ ownerId: owner, generation, reason: '' }),
    catalogRead: missing,
    catalog: { binding: missing, apply: missing },
  };
}
describe('Android editor ownership and concurrent writes', () => {
  afterEach(teardownTestDatabase);
  it('never opens an old owner result after the live request finishes in another generation', async () => {
    const db = await createTestDatabase();
    let current = true;
    const expiry = jasmine.createSpy();
    const lease = { ownerId: owner, generation, isCurrent: () => current, expire: expiry };
    const data = ingredientEditorData(lease, bridge(db));
    let read!: () => void, finish!: (value: IngredientModel) => void;
    const arrived = new Promise<void>((r) => (read = r));
    spyOn(data, 'get').and.callFake(() => {
      read();
      return new Promise((r) => (finish = r));
    });
    const root = document.createElement('div');
    document.body.append(root);
    const panel = await mountIngredientScreen(
      root,
      'i',
      lease,
      { navigate: async () => true, changed: () => undefined },
      data,
      async () => false,
    );
    try {
      const entering = panel.enter();
      await arrived;
      current = false;
      finish(row);
      await entering;
      expect(root.querySelector('input')).toBeNull();
      expect(expiry).toHaveBeenCalledTimes(1);
      expect(document.querySelector('ion-modal.show-modal .management-editor-sheet')).toBeNull();
    } finally {
      await panel.dispose();
      root.remove();
    }
  });
  it('joins the outer writer and rolls back both the ingredient and the AI batch', async () => {
    const db = await createTestDatabase();
    const p = bridge(db);
    const attempted = spyOn(p.catalog, 'apply').and.rejectWith(Error('Unexpected native writer'));
    const lease = { ownerId: owner, generation, isCurrent: () => true };
    const ingredients = ingredientEditorData(lease, p),
      recipes = recipeEditorData(lease, p);
    await expectAsync(
      db.withTransaction(async () => {
        await ingredients.save(null, 'i', sample);
        await recipes.apply([
          {
            new: {
              name: 'Gạo',
              category: 'Khác',
              caloriesPer100g: 75,
              proteinPer100g: 3,
              carbsPer100g: 12,
              fatPer100g: 1,
              fiberPer100g: 0,
            },
            grams: 80,
          },
        ]);
        throw Error('abort editor fixture');
      }),
    ).toBeRejectedWithError('abort editor fixture');
    expect(attempted).not.toHaveBeenCalled();
    expect(await db.getOne('SELECT COUNT(*) AS n FROM ingredient')).toEqual({ n: 0 });
  });
  it('rejects a foreign reply and never retries a write when the native outcome is unknown', async () => {
    const db = await createTestDatabase(),
      p = bridge(db),
      lease = { ownerId: owner, generation, isCurrent: () => true };
    const data = ingredientEditorData(lease, p);
    p.catalogRead = async () => ({ ownerId: 'bbbbbbbbbbbbbbb', op: 'getById', value: row });
    await expectAsync(data.get('i')).toBeRejectedWithError('Invalid ingredient reply.');
    p.catalog.binding = async () => ({ ownerId: owner, generation, reason: '' });
    const send = spyOn(p.catalog, 'apply').and.rejectWith(Error('ack lost'));
    await expectAsync(data.save(null, 'i', sample)).toBeRejectedWithError(
      'Invalid ingredient reply.',
    );
    expect(send).not.toHaveBeenCalled();
    p.catalogRead = async () => ({ ownerId: owner, op: 'getById', value: null });
    await expectAsync(data.save(null, 'i', sample)).toBeRejectedWithError('ack lost');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await db.getOne('SELECT COUNT(*) AS n FROM ingredient')).toEqual({ n: 0 });
  });
});

describe('Recipe save receipt', () => {
  afterEach(teardownTestDatabase);
  it('retries only the failed read, then stores explicitly revised portions under the original id', async () => {
    const db = await createTestDatabase(),
      p = bridge(db),
      lease = { ownerId: owner, generation, isCurrent: () => true },
      data = recipeEditorData(lease, p);
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES('i','Đậu','Khác',100,10,6,2,4)",
    );
    let remaining = 1,
      writes = 0;
    spyOn(db, 'execute').and.callFake(async function (this: Database, sql, params) {
      if (/INSERT INTO dish \(/u.test(sql)) writes++;
      return Object.getPrototypeOf(db).execute.call(this, sql, params);
    });
    const get = db.getOne.bind(db);
    spyOn(db, 'getOne').and.callFake(
      async <T>(sql: string, params?: unknown[]): Promise<T | null> => {
        if (
          remaining > 0 &&
          sql.includes('FROM dish_with_totals dwt') &&
          sql.includes('WHERE id = ?')
        ) {
          remaining--;
          throw Error('read failed after commit');
        }
        return get<T>(sql, params);
      },
    );
    const draft = {
      data: {
        name: 'Canh',
        description: null,
        servings: 1,
        image_url: null,
        type: 'ingredient_based' as const,
        source: 'custom' as const,
      },
      items: [{ ingredient_id: 'i', gram_weight: 30 }],
    };
    await expectAsync(data.save(null, 'receipt', draft)).toBeRejectedWithError(
      'read failed after commit',
    );
    expect(await get('SELECT count(*) AS n FROM dish')).toEqual({ n: 1 });
    expect((await data.save(null, 'receipt', draft)).id).toBe('receipt');
    expect(writes).toBe(1);
    remaining = 1;
    draft.data.servings = 2;
    await expectAsync(data.save('receipt', 'ignored', draft)).toBeRejectedWithError(
      'read failed after commit',
    );
    draft.data.servings = 3;
    expect((await data.save('receipt', 'ignored', draft)).servings).toBe(3);
    expect(await get('SELECT count(*) AS n FROM dish')).toEqual({ n: 1 });
  });
});

describe('New recipe whose first receipt was lost', () => {
  afterEach(teardownTestDatabase);
  it('retains the last confirmed draft if a later update rolls back, then accepts the same retry', async () => {
    const db = await createTestDatabase(),
      p = bridge(db),
      lease = { ownerId: owner, generation, isCurrent: () => true },
      data = recipeEditorData(lease, p);
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES('i','Đậu','Khác',100,10,6,2,4)",
    );
    const read = db.getOne.bind(db);
    let lose = true;
    spyOn(db, 'getOne').and.callFake(
      async <T>(sql: string, params?: unknown[]): Promise<T | null> => {
        if (lose && sql.includes('FROM dish_with_totals dwt') && sql.includes('WHERE id = ?')) {
          lose = false;
          throw Error('after commit');
        }
        return read<T>(sql, params);
      },
    );
    const draft = {
      data: {
        name: 'Món',
        description: null,
        servings: 1,
        image_url: null,
        type: 'ingredient_based' as const,
        source: 'custom' as const,
      },
      items: [{ ingredient_id: 'i', gram_weight: 50 }],
    };
    await expectAsync(data.save(null, 'fixed-id', draft)).toBeRejectedWithError('after commit');
    draft.data.servings = 3;
    await db.execute(
      "CREATE TRIGGER fail_editors BEFORE UPDATE ON dish WHEN NEW.id='fixed-id' BEGIN SELECT RAISE(ABORT,'unavailable'); END",
    );
    await expectAsync(data.save(null, 'fixed-id', draft)).toBeRejectedWithError(/unavailable/);
    expect(await read('SELECT servings FROM dish')).toEqual({ servings: 1 });
    await db.execute('DROP TRIGGER fail_editors');
    const recovered = await data.save(null, 'fixed-id', draft);
    expect([recovered.id, recovered.servings]).toEqual(['fixed-id', 3]);
    expect(await read('SELECT count(*) AS n FROM dish')).toEqual({ n: 1 });
  });
});
