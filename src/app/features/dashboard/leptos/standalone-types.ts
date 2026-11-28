import type { LeptosModule } from '../../../core/leptos-module';
export interface DashboardActor {
  id: string;
  generation: string;
}
export type DocumentTab = 'dashboard' | 'calendar' | 'management' | 'fitness';
export interface StandaloneSession {
  attach(host: HTMLElement): void;
  detach(): void;
  visible(): Promise<void>;
  day(iso: string): Promise<void>;
  online(connected: boolean): void;
  restored(): Promise<void>;
  profile(value: string): void;
  free(): void;
}
export interface StandaloneModule extends LeptosModule {
  mountDashboardTabs(
    root: HTMLElement,
    go: (path: string) => void,
    includeCalendar?: boolean,
    includeManagement?: boolean,
    includeFitness?: boolean,
  ): { selectTab?(tab: DocumentTab): void; selectCalendar?(value: boolean): void; free(): void };
  openStandaloneDashboard(
    owner: string,
    generation: string,
    profile: string,
    bridge: (op: string, data?: unknown) => unknown,
  ): StandaloneSession;
}
