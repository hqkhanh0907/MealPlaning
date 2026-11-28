import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import type { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { writeAccountData, type DataPort } from './bound-data';

export type MealLogCommand =
  | { op: 'markCompleted' | 'unmarkCompleted'; id: string }
  | { op: 'editServings'; id: string; servings: number };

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
  async run(db: Database, command: MealLogCommand, local: () => Promise<void>): Promise<void> {
    await writeAccountData(this.session, db, this.port, 'meals', command, local, 'empty-receipt');
  }
}
