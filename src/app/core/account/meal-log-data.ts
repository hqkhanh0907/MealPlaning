import { inject, Injectable, InjectionToken } from '@angular/core';
import { AccountSession } from './account-session';
import type { DataPort } from './bound-data';
import { MealDataPort, nativeMeals, type MealLogCommand } from './meal-data-port';
export type { MealLogCommand } from './meal-data-port';

export const MEAL_LOG_PORT = new InjectionToken<DataPort<MealLogCommand>>('MealPlanMeals', {
  providedIn: 'root',
  factory: () => ({ binding: (o) => nativeMeals.binding(o), apply: (o) => nativeMeals.apply(o) }),
});

@Injectable({ providedIn: 'root' })
export class MealLogData extends MealDataPort {
  constructor() {
    super(inject(AccountSession), inject(MEAL_LOG_PORT));
  }
}
