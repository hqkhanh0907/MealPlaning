import { registerPlugin } from '@capacitor/core';
import type { DeletedDishSnapshot, MealType } from '../models/meal-plan.types';
import type { Database } from '../services/database/database';
import { writeAccountData, type DataAccount, type DataPort, type UndoReceipt } from './bound-data';
export type MealLogCommand =
  | { op: 'markCompleted' | 'unmarkCompleted'; id: string }
  | { op: 'editServings'; id: string; servings: number }
  | { op: 'getOrCreateDay'; date: string }
  | { op: 'addToSlot'; slotId: string; dishId: string; servings: number }
  | { op: 'addToDayMeal'; dayId: string; mealType: MealType; dishId: string; servings: number }
  | { op: 'deletePlannedDish'; id: string }
  | { op: 'restorePlannedDish'; snapshot: DeletedDishSnapshot }
  | { op: 'getCopySource'; id: string }
  | { op: 'listRecentLogged'; limit: number }
  | {
      op: 'replaceDatePlan';
      date: string;
      items: readonly { mealType: MealType; dishId: string; servings: number }[];
    }
  | { op: 'copyDayIntoEmpty'; from: string; to: string }
  | { op: 'copyPreviousWeek'; from: string[]; to: string[] }
  | { op: 'movePlannedDish'; id: string; slotId: string };

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export const nativeMeals = registerPlugin<DataPort<MealLogCommand>>('MealPlanMeals');
export class MealDataPort {
  constructor(
    private readonly session: DataAccount,
    private readonly port: DataPort<MealLogCommand>,
  ) {}
  private readonly deleted = new WeakMap<object, { account: string; receipt: UndoReceipt }>();
  guard(): () => void {
    const binding = this.session.dataBinding();
    const owner = this.session.current()?.id;
    if (!binding || !owner) throw Error('Meals account required.');
    return () => {
      if (this.session.dataBinding() !== binding || this.session.current()?.id !== owner) {
        throw Error('Meals account changed.');
      }
    };
  }

  async run<T>(db: Database, command: MealLogCommand, local: () => Promise<T>): Promise<T> {
    const account = this.session.dataBinding();
    const previous =
      command.op === 'restorePlannedDish' ? this.deleted.get(command.snapshot) : undefined;
    if (previous && previous.account !== account) throw Error('Meals account changed.');
    const undo =
      command.op === 'restorePlannedDish' || command.op === 'deletePlannedDish'
        ? (previous?.receipt ?? {})
        : null;
    const empty =
      command.op === 'markCompleted' ||
      command.op === 'unmarkCompleted' ||
      command.op === 'editServings' ||
      command.op === 'movePlannedDish';
    const count =
      command.op === 'replaceDatePlan' ||
      command.op === 'copyDayIntoEmpty' ||
      command.op === 'copyPreviousWeek';
    const result = await writeAccountData(
      this.session,
      db,
      this.port,
      'meals',
      command,
      local,
      undo ?? (count ? 'meal-count' : empty ? 'empty-receipt' : 'binding'),
    );
    if (undo && this.session.dataBinding() !== account) throw Error('Meals account changed.');
    if (command.op === 'listRecentLogged') {
      if (!Array.isArray(result)) throw Error('Meals returned an invalid dish list.');
      return result;
    }
    if (count) {
      if (command.op === 'copyPreviousWeek') {
        if (
          result &&
          typeof result === 'object' &&
          'copiedCount' in result &&
          'daysAffected' in result &&
          isCount(result.copiedCount) &&
          isCount(result.daysAffected) &&
          result.daysAffected <= 7 &&
          result.daysAffected <= result.copiedCount
        )
          return result;
      } else if (isCount(result)) return result;
      throw Error('Meals returned an invalid count.');
    }
    if (
      empty ||
      ((command.op === 'deletePlannedDish' || command.op === 'getCopySource') && result === null)
    )
      return result;
    if (
      !result ||
      typeof result !== 'object' ||
      !('id' in result) ||
      typeof result.id !== 'string'
    ) {
      throw Error('Meals returned an invalid row.');
    }
    if (
      ((command.op === 'deletePlannedDish' || command.op === 'getCopySource') &&
        result.id !== command.id) ||
      (command.op === 'restorePlannedDish' && result.id !== command.snapshot.id)
    )
      throw Error('Meals returned an invalid row.');
    if (
      command.op === 'getCopySource' &&
      (!('dish_id' in result) ||
        typeof result.dish_id !== 'string' ||
        !('servings' in result) ||
        typeof result.servings !== 'number')
    )
      throw Error('Meals returned an invalid row.');
    if (undo && account && command.op === 'deletePlannedDish') {
      this.deleted.set(result, { account, receipt: undo });
    }
    return result;
  }
}
