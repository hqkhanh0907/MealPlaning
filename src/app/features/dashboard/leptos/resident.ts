import type { StandaloneSession } from './standalone-types';
export type DashboardNavigation = (
  target: string,
  state?: Record<string, string>,
) => Promise<boolean>;
export interface ResidentDashboard {
  binding: string;
  session: StandaloneSession;
  mount(host: HTMLElement, go: DashboardNavigation, stillWanted: () => boolean): Promise<boolean>;
  leave(host: HTMLElement): void;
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
