import { inject, Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../account/account-session';
import { NATIVE_CALENDAR_READ } from '../account/calendar-read';
import { MealLogData } from '../account/meal-log-data';
import { Database } from '../services/database/database';
import { DayPlanRows } from './day-plan-rows';
export { PLANNED_DISH_SELECT_FRAGMENT } from './day-plan-rows';

@Injectable({ providedIn: 'root' })
export class DayPlanRepository extends DayPlanRows {
  constructor() {
    const android = Capacitor.getPlatform() === 'android';
    super(
      inject(Database),
      inject(NATIVE_CALENDAR_READ),
      android ? inject(AccountSession) : null,
      android ? inject(MealLogData) : null,
    );
  }
}
