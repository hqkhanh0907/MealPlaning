import { openCalendarData, type CalendarLease, type CalendarPlatform } from './data';
import type { MealLogCommand } from '../../../../core/account/meal-data-port';
import type { DataPort } from '../../../../core/account/bound-data';
import type { Database } from '../../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';

describe('Calendar data in the signed-in document', () => {
  const date = '2026-11-29',
    owner = 'aaaaaaaaaaaaaaa',
    generation = 'session-1';
  let db: Database, lease: CalendarLease, platform: CalendarPlatform;
  let binding: jasmine.Spy, apply: jasmine.Spy, readDays: jasmine.Spy;
  const bound = { ownerId: owner, generation, reason: '' };
  beforeEach(async () => {
    db = await createTestDatabase();
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES ('i','Đậu','Khác',100,8,13,2,3)",
    );
    await db.execute(
      "INSERT INTO dish(id,name,type,source,servings) VALUES ('recipe','Cơm đậu','ingredient_based','custom',2)",
    );
    await db.execute(
      "INSERT INTO dish_ingredient(id,ingredient_id,dish_id,gram_weight) VALUES ('l','i','recipe',100)",
    );
    lease = { ownerId: owner, generation, isCurrent: () => true };
    const unavailable = { code: 'UNIMPLEMENTED' };
    binding = jasmine.createSpy('meal binding').and.rejectWith(unavailable);
    apply = jasmine.createSpy('meal apply').and.rejectWith(unavailable);
    readDays = jasmine.createSpy('native day range').and.resolveTo(null);
    platform = {
      database: async () => db,
      authority: async () => bound,
      meals: { binding, apply },
      recipes: {
        binding: async () => {
          throw unavailable;
        },
        apply: async () => {
          throw unavailable;
        },
      },
      readDays,
      dashboard: async () => null,
    };
  });
  afterEach(teardownTestDatabase);
  it('keeps a pure day read separate from create, and builds the recipe forecast from SQLite', async () => {
    const data = openCalendarData(lease, platform);
    expect(await data.day(date)).toBeNull();
    expect(await data.range(date, date)).toEqual([]);
    expect((await data.catalog()).map((d) => [d.name, d.total_calories])).toEqual([
      ['Cơm đậu', 50],
    ]);
    const day = (await data.command({ op: 'getOrCreateDay', date })) as { id: string };
    const item = (await data.command({
      op: 'addToDayMeal',
      dayId: day.id,
      mealType: 'lunch',
      dishId: 'recipe',
      servings: 1.5,
    })) as { id: string };
    expect((await data.totals(date)).calories).toBe(75);
    expect(
      (await data.day(date))?.meal_slots.find((s) => s.meal_type === 'lunch')?.planned_dishes[0].id,
    ).toBe(item.id);
    expect(await data.recent()).toEqual([]);
    await data.command({ op: 'markCompleted', id: item.id });
    expect((await data.recent()).map((d) => d.id)).toEqual(['recipe']);
    expect(await data.command({ op: 'getCopySource', id: item.id })).toEqual(
      jasmine.objectContaining({ dish_id: 'recipe', servings: 1.5 }),
    );
  });
  it('reads uncommitted rows and keeps writes, including Undo, in the original outer transaction', async () => {
    binding.and.resolveTo(bound);
    const data = openCalendarData(lease, platform);
    await expectAsync(
      db.withTransaction(async () => {
        const day = (await data.command({ op: 'getOrCreateDay', date })) as { id: string };
        const item = (await data.command({
          op: 'addToDayMeal',
          dayId: day.id,
          mealType: 'lunch',
          dishId: 'recipe',
          servings: 2,
        })) as { id: string };
        await data.command({ op: 'markCompleted', id: item.id });
        expect((await data.totals(date)).calories).toBe(100);
        expect((await data.recent())[0].id).toBe('recipe');
        const receipt = await data.remove(item.id);
        expect(receipt).not.toBeNull();
        expect((await data.totals(date)).calories).toBe(0);
        await data.restore(receipt!);
        expect((await data.range(date, date))[0].meal_slots[1].planned_dishes[0].id).toBe(item.id);
        throw Error('outer rollback');
      }),
    ).toBeRejectedWithError('outer rollback');
    expect(readDays).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(await data.day(date)).toBeNull();
    expect(await db.getOne('SELECT id FROM planned_dish LIMIT 1')).toBeNull();
  });
  it('does not publish data after a later sign-in and rolls back a lost lease before commit', async () => {
    const data = openCalendarData(lease, platform);
    readDays.and.callFake(async () => {
      lease.isCurrent = () => false;
      return [];
    });
    await expectAsync(data.day(date)).toBeRejectedWithError(/account changed/i);
    lease.isCurrent = () => true;
    const write = db.execute.bind(db);
    spyOn(db, 'execute').and.callFake(async (sql, values) => {
      await write(sql, values);
      lease.isCurrent = () => false;
    });
    await expectAsync(data.command({ op: 'getOrCreateDay', date })).toBeRejectedWithError(
      /account changed/i,
    );
    expect(await db.getOne('SELECT id FROM day_plan WHERE date=?', [date])).toBeNull();
  });
  it('keeps the original native delete receipt for a transient binding failure and rejects a copied or foreign receipt', async () => {
    const deleted = {
      id: 'p',
      meal_slot_id: 's',
      dish_id: 'recipe',
      servings: 1,
      sort_order: 0,
      is_completed: 0,
      completed_at: null,
      calories: null,
      protein: null,
      carbs: null,
      fat: null,
      fiber: null,
      created_at: '2026-11-29 10:00:00',
    };
    let checks = 0;
    binding.and.callFake(async () => {
      if (++checks > 1) throw Error('temporary');
      return bound;
    });
    const calls: MealLogCommand[] = [];
    apply.and.callFake(async (r: Parameters<DataPort<MealLogCommand>['apply']>[0]) => {
      calls.push(r.command);
      return { ...bound, value: deleted };
    });
    const data = openCalendarData(lease, platform);
    const receipt = await data.remove('p');
    expect(receipt).toBe(deleted);
    await expectAsync(data.restore({ ...receipt })).toBeRejectedWithError(/receipt/i);
    const another = openCalendarData({ ...lease, generation: 'two' }, platform);
    await expectAsync(another.restore(receipt!)).toBeRejectedWithError(/receipt/i);
    await data.restore(receipt!);
    expect(calls.map((c) => c.op)).toEqual(['deletePlannedDish', 'restorePlannedDish']);
    await expectAsync(data.restore(receipt!)).toBeRejectedWithError(/receipt/i);
  });
  it('uses the native recent read with the picker limit and never replays an uncertain mutation', async () => {
    binding.and.resolveTo(bound);
    apply.and.callFake(async (r: Parameters<DataPort<MealLogCommand>['apply']>[0]) => {
      if (r.command.op === 'listRecentLogged') return { ...bound, value: [] };
      throw { code: 'meals_data_error' };
    });
    const data = openCalendarData(lease, platform);
    await data.recent();
    expect(apply.calls.first().args[0].command).toEqual({ op: 'listRecentLogged', limit: 20 });
    await expectAsync(data.command({ op: 'getOrCreateDay', date })).toBeRejected();
    expect(await db.getOne('SELECT id FROM day_plan LIMIT 1')).toBeNull();
  });
});
