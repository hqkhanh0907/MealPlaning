import type { DayPlanWithSlots, WeekDayTotal } from '../models/meal-plan.types';
import { loadLeptosModule, type LeptosModule } from '../leptos-module';

type WeekTotals = Omit<WeekDayTotal, 'isToday' | 'isPast'>;
type Request =
  | {
      mode: 'day';
      date: string;
      read(): Promise<DayPlanWithSlots | null>;
      create(): Promise<unknown>;
      publish(value: DayPlanWithSlots): void;
    }
  | {
      mode: 'week';
      dates: string[];
      target: number;
      range(): Promise<DayPlanWithSlots[]>;
      publish(value: WeekTotals[]): void;
    };
interface CalendarModule extends LeptosModule {
  hydrateAndroidCalendar?(
    kind: string,
    days: string[],
    target: number,
    action: (op: string, value?: unknown) => unknown,
  ): Promise<void>;
}

export async function hydrateCalendar(request: Request, current: () => boolean): Promise<boolean> {
  const module: CalendarModule | null = await loadLeptosModule().catch(() => null);
  if (!module?.hydrateAndroidCalendar) return false;
  const dates = request.mode === 'day' ? [request.date] : request.dates;
  const target = request.mode === 'week' ? request.target : 0;
  await module.hydrateAndroidCalendar(request.mode, dates, target, (op, value) => {
    if (op === 'current') return current();
    if (request.mode === 'day') {
      if (op === 'read') return request.read();
      if (op === 'create') return request.create();
      if (op === 'publish') return request.publish(value as DayPlanWithSlots);
    } else {
      if (op === 'range') return request.range();
      if (op === 'publish') return request.publish(value as WeekTotals[]);
    }
    throw Error('Unknown calendar hydration operation.');
  });
  return true;
}
