import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import type { DeletedDishSnapshot, MealType } from '../models/meal-plan.types';
import type { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { writeAccountData, type DataPort, type UndoReceipt } from './bound-data';

export type MealLogCommand =
  | { op: 'markCompleted' | 'unmarkCompleted'; id: string }
  | { op: 'editServings'; id: string; servings: number }
  | { op: 'getOrCreateDay'; date: string }
  | { op: 'addToSlot'; slotId: string; dishId: string; servings: number }
  | { op: 'addToDayMeal'; dayId: string; mealType: MealType; dishId: string; servings: number }
  | { op: 'deletePlannedDish'; id: string }
  | { op: 'restorePlannedDish'; snapshot: DeletedDishSnapshot }
  | { op: 'movePlannedDish'; id: string; slotId: string };

const plugin = registerPlugin<DataPort<MealLogCommand>>('MealPlanMeals');
export const MEAL_LOG_PORT = new InjectionToken<DataPort<MealLogCommand>>('MealPlanMeals', {
  providedIn: 'root',
  factory: () => ({
    binding: (request) => plugin.binding(request),
    apply: (request) => plugin.apply(request),
  }),
});

@Injectable({ providedIn: 'root' })
export class MealLogData {
  private readonly session = inject(AccountSession);
  private readonly port = inject(MEAL_LOG_PORT);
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
    const result = await writeAccountData(
      this.session,
      db,
      this.port,
      'meals',
      command,
      local,
      undo ?? (empty ? 'empty-receipt' : 'binding'),
    );
    if (undo && this.session.dataBinding() !== account) throw Error('Meals account changed.');
    if (empty || (command.op === 'deletePlannedDish' && result === null)) return result;
    if (
      !result ||
      typeof result !== 'object' ||
      !('id' in result) ||
      typeof result.id !== 'string'
    ) {
      throw Error('Meals returned an invalid row.');
    }
    if (
      (command.op === 'deletePlannedDish' && result.id !== command.id) ||
      (command.op === 'restorePlannedDish' && result.id !== command.snapshot.id)
    )
      throw Error('Meals returned an invalid row.');
    if (undo && account && command.op === 'deletePlannedDish') {
      this.deleted.set(result, { account, receipt: undo });
    }
    return result;
  }
}
