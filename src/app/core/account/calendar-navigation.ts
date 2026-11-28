import { loadedLeptosModule, type LeptosModule } from '../leptos-module';
import type { PendingMealTarget } from '../stores/calendar.store';

export type CalendarEntry =
  | { kind: 'add'; date: string }
  | { kind: 'focus'; target: PendingMealTarget };
interface CalendarNavigation extends LeptosModule {
  putCalendarEntry(token: string, binding: string, entry: string): void;
  cancelCalendarEntry(token: string): void;
  takeCalendarEntry(token: string, binding: string): string | undefined;
}
const stateKey = 'healthmateCalendarEntry';

function available(module: LeptosModule | undefined): module is CalendarNavigation {
  return (
    !!module &&
    'putCalendarEntry' in module &&
    typeof module.putCalendarEntry === 'function' &&
    'cancelCalendarEntry' in module &&
    typeof module.cancelCalendarEntry === 'function' &&
    'takeCalendarEntry' in module &&
    typeof module.takeCalendarEntry === 'function'
  );
}

export function openCalendarEntry(
  binding: string | null,
  entry: CalendarEntry,
  navigate: (state: Record<string, string>) => Promise<boolean>,
): Promise<boolean> | undefined {
  const module = loadedLeptosModule();
  if (!available(module)) return undefined;
  if (!binding) return Promise.resolve(false);
  const token = crypto.randomUUID();
  module.putCalendarEntry(token, binding, JSON.stringify(entry));
  return (async () => {
    let reached = false;
    try {
      reached = await navigate({ [stateKey]: token });
      return reached;
    } finally {
      if (!reached) module.cancelCalendarEntry(token);
    }
  })();
}

export function takeCalendarEntry(
  binding: string | null,
  state: unknown,
): CalendarEntry | null | undefined {
  if (
    !state ||
    typeof state !== 'object' ||
    !(stateKey in state) ||
    typeof state[stateKey] !== 'string'
  )
    return undefined;
  const module = loadedLeptosModule();
  if (!available(module)) return null;
  const value = module.takeCalendarEntry(state[stateKey], binding ?? '');
  return value === undefined ? null : (JSON.parse(value) as CalendarEntry);
}
