import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import type { MealType } from '../models/meal-plan.types';
import type { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { writeAccountData, type DataPort } from './bound-data';

export type MealLogCommand =
  | { op: 'markCompleted' | 'unmarkCompleted'; id: string }
  | { op: 'editServings'; id: string; servings: number }
  | { op: 'getOrCreateDay'; date: string }
  | { op: 'addToSlot'; slotId: string; dishId: string; servings: number }
  | { op: 'addToDayMeal'; dayId: string; mealType: MealType; dishId: string; servings: number };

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
    const empty =
      command.op === 'markCompleted' ||
      command.op === 'unmarkCompleted' ||
      command.op === 'editServings';
    const result = await writeAccountData(
      this.session,
      db,
      this.port,
      'meals',
      command,
      local,
      empty ? 'empty-receipt' : 'binding',
    );
    if (
      !empty &&
      (!result || typeof result !== 'object' || !('id' in result) || typeof result.id !== 'string')
    ) {
      throw Error('Meals returned an invalid row.');
    }
    return result;
  }
}
