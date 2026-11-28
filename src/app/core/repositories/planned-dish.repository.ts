import { inject, Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { MealLogData } from '../account/meal-log-data';
import { Database } from '../services/database/database';
import { DayPlanRepository } from './day-plan.repository';
import { PlannedDishRows } from './planned-dish-rows';
export type { DateMealPlanItem } from './planned-dish-rows';

@Injectable({ providedIn: 'root' })
export class PlannedDishRepository extends PlannedDishRows {
  constructor() {
    super(
      inject(Database),
      inject(DayPlanRepository),
      Capacitor.getPlatform() === 'android' ? inject(MealLogData) : null,
    );
  }
}
