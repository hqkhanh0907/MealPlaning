import type { CalendarEntry } from '../../../../core/account/calendar-navigation';
import type { UserProfile } from '../../../../core/models/user-profile.model';
export interface CalendarSession {
  attach(root: HTMLElement): void;
  detach(): void;
  suspend(): void;
  activate(): void;
  enter(entry?: CalendarEntry | null): Promise<void>;
  day(today: string): Promise<void>;
  profile(json: string): void;
  online(value: boolean): void;
  invalidate(): Promise<void>;
  back(): boolean;
  overlayKind(): string;
  focus(): boolean;
  expireUndo(id: number): void;
  action(action: unknown): Promise<void>;
  free(): void;
}
export interface CalendarModule {
  openStandaloneCalendar(
    owner: string,
    generation: string,
    profileJson: string,
    today: string,
    bridge: (op: string, data?: unknown) => unknown,
  ): CalendarSession;
}
export interface CalendarStart {
  ownerId: string;
  generation: string;
  profile: UserProfile;
}
