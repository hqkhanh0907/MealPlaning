import { InjectionToken } from '@angular/core';
import { readAccountCalendar } from './native-calendar-read';
export { readAccountCalendar, type NativeCalendarDays } from './native-calendar-read';

export const NATIVE_CALENDAR_READ = new InjectionToken<typeof readAccountCalendar>(
  'Native calendar read',
  {
    providedIn: 'root',
    factory: () => readAccountCalendar,
  },
);
