import { loadLeptosModule, type LeptosModule } from '../leptos-module';
import { nativeAccount } from './native-account';
import type { NativeDashboardSummary } from './dashboard-read';

export interface RefreshTicket {
  request: number;
  owner: string | null;
  generation: string | null;
  date: string;
}
interface Ports<T> {
  current(): RefreshTicket;
  local(): Promise<T>;
  publishNative(value: NativeDashboardSummary): void;
  publishLocal(value: T): void;
  finish(failed: boolean): void;
}
interface Coordinator extends LeptosModule {
  refreshAndroidDashboard?(
    ticket: RefreshTicket,
    action: (name: string, value?: unknown) => unknown,
  ): Promise<void>;
}

export const dashboardTransport = {
  refresh: refreshAndroidDashboard,
  read: (options: { date: string }): Promise<NativeDashboardSummary> =>
    nativeAccount.dashboardSummary(options),
};

async function refreshAndroidDashboard<T>(
  ticket: RefreshTicket,
  ports: Ports<T>,
): Promise<boolean> {
  const module: Coordinator | null = await loadLeptosModule().catch(() => null);
  if (!module?.refreshAndroidDashboard) return false;
  await module.refreshAndroidDashboard(ticket, (name, value) => {
    switch (name) {
      case 'current':
        return ports.current();
      case 'native':
        return dashboardTransport.read({ date: ticket.date });
      case 'local':
        return ports.local();
      case 'publishNative':
        return ports.publishNative(value as NativeDashboardSummary);
      case 'publishLocal':
        return ports.publishLocal(value as T);
      case 'finish':
        return ports.finish(value === true);
      default:
        throw Error('Unknown dashboard refresh operation.');
    }
  });
  return true;
}
