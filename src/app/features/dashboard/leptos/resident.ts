import type { CalendarEntry } from '../../../core/account/calendar-navigation';
import type { CalendarPanel } from '../../calendar/leptos/standalone/panel';
import type { UserProfile } from '../../../core/models/user-profile.model';
import type { FitnessPanel } from '../../fitness/leptos/standalone/panel';
import type { FitnessRoute } from '../../fitness/leptos/standalone/types';
import type { StandaloneSession } from './standalone-types';
export type DashboardNavigation = (
  target: string,
  state?: Record<string, string>,
) => Promise<boolean>;
export interface ResidentDashboard {
  binding: string;
  session: StandaloneSession;
  mount(host: HTMLElement, go: DashboardNavigation, stillWanted: () => boolean): Promise<boolean>;
  mountCalendar?: (
    host: HTMLElement,
    go: DashboardNavigation,
    stillWanted: () => boolean,
    entry: CalendarEntry | null,
    context: () => { day: string; profile: UserProfile | null; online: boolean },
  ) => Promise<CalendarPanel | null>;
  leave(host: HTMLElement): void;
  mountFitness?: (
    host: HTMLElement,
    route: FitnessRoute,
    go: DashboardNavigation,
    stillWanted: () => boolean,
    refreshReminders: () => Promise<void>,
  ) => Promise<FitnessPanel | null>;
  dispose(): void;
}
export const dashboardDocument: { resident: ResidentDashboard | null } = { resident: null };
export function retainedDashboard(binding: string | null): ResidentDashboard | null {
  const current = dashboardDocument.resident;
  if (current && current.binding !== binding) {
    current.dispose();
    return null;
  }
  return current;
}
