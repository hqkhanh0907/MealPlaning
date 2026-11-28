import { accountData, type DataAccount, type DataPort } from '../../../../core/account/bound-data';
import {
  MealDataPort,
  nativeMeals,
  type MealLogCommand,
} from '../../../../core/account/meal-data-port';
import { nativeCatalogPort } from '../../../../core/account/native-catalog-port';
import { readAccountCalendar } from '../../../../core/account/native-calendar-read';
import { readAccountDashboard } from '../../../../core/account/dashboard-read';
import { databaseAuthority } from '../../../../core/account/native-profile';
import type { DishListItem } from '../../../../core/models/management.model';
import type {
  DayPlanWithSlots,
  DeletedDishSnapshot,
} from '../../../../core/models/meal-plan.types';
import type { NutritionTotals } from '../../../../core/models/nutrition';
import { DayPlanRows } from '../../../../core/repositories/day-plan-rows';
import { PlannedDishRows } from '../../../../core/repositories/planned-dish-rows';
import { DISH_PER_SERVING } from '../../../../core/repositories/dish-per-serving.sql';
import { Database } from '../../../../core/services/database/database';
import { documentAccountDatabase } from '../../../../core/services/database/document-account-database';
import { readDailyNutritionTotals } from '../../../../core/services/nutrition/daily-totals';
import { parseLocalDate } from '../../../../core/utils/local-date';
import { environment } from '../../../../../environments/environment';

export interface CalendarLease {
  ownerId: string;
  generation: string;
  isCurrent(): boolean;
}
export interface CalendarData {
  day(date: string): Promise<DayPlanWithSlots | null>;
  range(start: string, end: string): Promise<DayPlanWithSlots[]>;
  totals(date: string): Promise<NutritionTotals>;
  catalog(): Promise<readonly DishListItem[]>;
  recent(limit?: number): Promise<readonly DishListItem[]>;
  command(command: MealLogCommand): Promise<unknown>;
  remove(id: string): Promise<object | null>;
  restore(receipt: object): Promise<unknown>;
}
export interface CalendarPlatform {
  database(lease: CalendarLease): Promise<Database>;
  authority: typeof databaseAuthority;
  meals: DataPort<MealLogCommand>;
  recipes: DataPort<{ op: 'listDishes' }>;
  readDays: typeof readAccountCalendar;
  dashboard: typeof readAccountDashboard;
}
const android: CalendarPlatform = {
  database: (lease) =>
    documentAccountDatabase(
      environment.dbName.replace(/\.db$/, '') + '_' + lease.ownerId,
      lease.ownerId,
      lease.generation,
    ).accountWriter(),
  authority: databaseAuthority,
  meals: nativeMeals,
  recipes: nativeCatalogPort,
  readDays: readAccountCalendar,
  dashboard: readAccountDashboard,
};

class CalendarDatabase extends Database {
  constructor(
    private readonly database: Database,
    private readonly current: () => void,
    private readonly authorize: () => Promise<void>,
  ) {
    super();
  }
  get hasActiveTransaction(): boolean {
    return this.database.hasActiveTransaction;
  }
  initialize(): Promise<void> {
    return this.database.initialize();
  }
  override async accountWriter(): Promise<Database> {
    const current = await this.database.accountWriter();
    return current === this.database
      ? this
      : new CalendarDatabase(current, this.current, this.authorize);
  }
  async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
    await this.authorize();
    const result = await this.database.query<T>(sql, params);
    await this.authorize();
    return result;
  }
  async execute(sql: string, params?: unknown[]): Promise<void> {
    this.current();
    await this.database.execute(sql, params);
    this.current();
  }
  async withTransaction<T>(work: () => Promise<T>): Promise<T> {
    await this.authorize();
    return this.database.withTransaction(async () => {
      this.current();
      const result = await work();
      await this.authorize();
      return result;
    });
  }
}

export function openCalendarData(
  lease: CalendarLease,
  platform: CalendarPlatform = android,
): CalendarData {
  const actor = { id: lease.ownerId },
    key = JSON.stringify([lease.ownerId, lease.generation]);
  const session: DataAccount = {
    current: () => (lease.isCurrent() ? actor : null),
    dataBinding: () => (lease.isCurrent() ? key : null),
    nativeGeneration: () => lease.generation,
  };
  const guard = (): void => {
    if (!lease.isCurrent() || !lease.ownerId || !lease.generation)
      throw Error('Calendar account changed.');
  };
  const authorize = async (): Promise<void> => {
    guard();
    const grant = await platform.authority(lease.ownerId);
    guard();
    if (
      grant.ownerId !== lease.ownerId ||
      grant.generation !== lease.generation ||
      typeof grant.reason !== 'string' ||
      grant.reason === 'session_revoked'
    )
      throw Error('Calendar account changed.');
  };
  const writer = new MealDataPort(session, platform.meals);
  const deleted = new WeakSet<DeletedDishSnapshot>();
  const contexts = new WeakMap<
    Database,
    { db: Database; days: DayPlanRows; meals: PlannedDishRows }
  >();
  const read = async (
    start: string,
    end: string,
    owner: string,
  ): Promise<DayPlanWithSlots[] | null> => {
    await authorize();
    const result = await platform.readDays(start, end, owner);
    await authorize();
    if ((await platform.database(lease)).hasActiveTransaction) return null;
    return result;
  };
  async function withData<T>(
    work: (ctx: { db: Database; days: DayPlanRows; meals: PlannedDishRows }) => Promise<T>,
  ): Promise<T> {
    guard();
    const connection = await platform.database(lease);
    guard();
    let ctx = contexts.get(connection);
    if (!ctx) {
      const db = new CalendarDatabase(connection, guard, authorize);
      const days = new DayPlanRows(db, read, session, writer);
      ctx = { db, days, meals: new PlannedDishRows(db, days, writer) };
      contexts.set(connection, ctx);
    }
    const result = await work(ctx);
    guard();
    return result;
  }
  const remove = (id: string): Promise<DeletedDishSnapshot | null> =>
    withData(async ({ meals }) => {
      const row = await meals.delete(id);
      if (row) deleted.add(row);
      return row;
    });
  const restore = (value: object): Promise<unknown> =>
    withData(async ({ meals }) => {
      const row = value as DeletedDishSnapshot;
      if (!deleted.has(row)) throw Error('Unknown calendar undo receipt.');
      const result = await meals.restoreDeletedDish(row);
      deleted.delete(row);
      return result;
    });
  return {
    day: (date) => withData(({ days }) => days.findByDate(date)),
    range: (start, end) => withData(({ days }) => days.findByDateRange(start, end)),
    totals: (date) =>
      withData(async ({ db }) => {
        if (!db.hasActiveTransaction && Number.isFinite(parseLocalDate(date).getTime())) {
          await authorize();
          const value = await platform.dashboard(date, lease.ownerId);
          await authorize();
          if (value && !(await db.accountWriter()).hasActiveTransaction) return value.totals;
        }
        return readDailyNutritionTotals(db, date);
      }),
    catalog: () =>
      withData(async ({ db }) => {
        if (!db.hasActiveTransaction) {
          const result = await accountData<DishListItem[], { op: 'listDishes' }>(
            session.current,
            { op: 'listDishes' },
            platform.recipes,
            'catalog',
            lease.generation,
          );
          guard();
          if (result.native && !(await db.accountWriter()).hasActiveTransaction) {
            if (!Array.isArray(result.value)) throw Error('Catalog returned an invalid dish list.');
            return result.value;
          }
        }
        return db.query<DishListItem>(
          'SELECT * FROM ' + DISH_PER_SERVING + ' ORDER BY name COLLATE NOCASE ASC',
        );
      }),
    recent: (limit = 20) => withData(({ meals }) => meals.listRecentLogged(limit)),
    command: (cmd) => {
      if (cmd.op === 'deletePlannedDish') return remove(cmd.id);
      if (cmd.op === 'restorePlannedDish') return restore(cmd.snapshot);
      return withData<unknown>(({ days, meals }) => {
        switch (cmd.op) {
          case 'getOrCreateDay':
            return days.getOrCreateForDate(cmd.date);
          case 'getCopySource':
            return meals.getCopySource(cmd.id);
          case 'addToSlot':
            return meals.addToSlot(cmd.slotId, cmd.dishId, cmd.servings);
          case 'addToDayMeal':
            return meals.addToDayMeal(cmd.dayId, cmd.mealType, cmd.dishId, cmd.servings);
          case 'markCompleted':
            return meals.markCompleted(cmd.id);
          case 'unmarkCompleted':
            return meals.unmarkCompleted(cmd.id);
          case 'editServings':
            return meals.editServings(cmd.id, cmd.servings);
          case 'movePlannedDish':
            return meals.moveToSlot(cmd.id, cmd.slotId);
          case 'replaceDatePlan':
            return meals.replaceDatePlan(cmd.date, cmd.items);
          case 'copyDayIntoEmpty':
            return meals.copyDayIntoEmpty(cmd.from, cmd.to);
          case 'copyPreviousWeek':
            return meals.copyWeekDates(cmd.from, cmd.to);
          case 'listRecentLogged':
            return meals.listRecentLogged(cmd.limit);
          default:
            throw Error('Unknown calendar meal command.');
        }
      });
    },
    remove,
    restore,
  };
}
