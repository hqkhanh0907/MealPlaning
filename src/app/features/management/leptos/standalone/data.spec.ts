import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import type { Database } from '../../../../core/services/database/database';
import {
  managementData,
  type ManagementData,
  type ManagementLease,
  type ManagementPlatform,
} from './data';

describe('Management catalog data ownership', () => {
  let db: Database, lease: ManagementLease, platform: ManagementPlatform, data: ManagementData;
  const binding = { ownerId: 'aaaaaaaaaaaaaaa', generation: 'one', reason: '' };
  const missing = { code: 'UNIMPLEMENTED' };
  const read = jasmine.createSpy('ingredient reader'),
    apply = jasmine.createSpy('bound recipe/mutation'),
    bind = jasmine.createSpy('binding');
  beforeEach(async () => {
    db = await createTestDatabase();
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES ('a','Đậu xanh','Đậu & Hạt',100,9,12,1,4)",
    );
    lease = { ownerId: binding.ownerId, generation: binding.generation, isCurrent: () => true };
    read.calls.reset();
    apply.calls.reset();
    bind.calls.reset();
    read.and.rejectWith(missing);
    apply.and.rejectWith(missing);
    bind.and.rejectWith(missing);
    platform = {
      authority: async () => binding,
      catalogRead: read,
      catalog: { binding: bind, apply },
      writer: async () => db,
    };
    data = managementData(lease, platform);
  });
  afterEach(teardownTestDatabase);
  it('preserves the SQLite ingredient accent search and the outer writer transaction', async () => {
    expect((await data.list('ingredients', ' dau xanh ')).map((r) => r.id)).toEqual(['a']);
    expect(read).toHaveBeenCalledOnceWith({
      ownerId: lease.ownerId,
      command: { op: 'searchByName', query: 'dau xanh' },
    });
    read.calls.reset();
    await db.query('PRAGMA foreign_keys=ON');
    expect(await db.query('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);
    await expectAsync(
      db.withTransaction(async () => {
        await db.execute(
          "INSERT INTO dish(id,name,type,source,servings) VALUES ('d','Soupe','ingredient_based','custom',2)",
        );
        await db.execute(
          "INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight) VALUES('l','d','a',100)",
        );
        expect(await data.count('ingredients', 'a')).toBe(1);
        expect(await data.list('dishes', 'Soup')).toEqual([
          jasmine.objectContaining({ id: 'd', total_calories: 50 }),
        ]);
        await data.remove('dishes', 'd');
        expect(await data.count('ingredients', 'a')).toBe(0);
        throw Error('undo enclosing edit');
      }),
    ).toBeRejectedWithError('undo enclosing edit');
    expect(read).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(await data.count('ingredients', 'a')).toBe(0);
  });
  it('verifies bindings around read and never repeats a failed native mutation locally', async () => {
    read.and.callFake(async () => ({ ownerId: 'bbbbbbbbbbbbbbb', op: 'list', value: [] }));
    await expectAsync(data.list('ingredients', '')).toBeRejected();
    read.and.callFake(async () => {
      lease.isCurrent = () => false;
      return { ownerId: lease.ownerId, op: 'list', value: [] };
    });
    await expectAsync(data.list('ingredients', '')).toBeRejectedWithError(/account changed/i);
    lease.isCurrent = () => true;
    bind.and.resolveTo(binding);
    apply.and.rejectWith({ code: 'catalog_data_error' });
    await expectAsync(data.remove('ingredients', 'a')).toBeRejected();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(await db.getOne("SELECT id FROM ingredient WHERE id='a'")).toEqual({ id: 'a' });
  });
  it('sends a count and a deletion through the original authenticated recipe endpoint', async () => {
    bind.and.resolveTo(binding);
    apply.and.callFake(async (r) => ({
      ...binding,
      value: r.command.op === 'countPlannedDishReferences' ? 2 : null,
    }));
    expect(await data.count('dishes', 'd')).toBe(2);
    await data.remove('dishes', 'd');
    expect(apply.calls.allArgs().map(([r]) => r.command)).toEqual([
      { op: 'countPlannedDishReferences', id: 'd' },
      { op: 'deleteRecipe', id: 'd' },
    ]);
  });
});
