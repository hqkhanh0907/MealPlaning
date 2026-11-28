import type { AccountReply } from '../../../../core/account/account-auth-port';
import type { CalendarEntry } from '../../../../core/account/calendar-navigation';
import type { MealLogCommand } from '../../../../core/account/meal-log-data';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { localIsoDate } from '../../../../core/utils/local-date';
import { pickKeyMetric } from '../../../../core/utils/key-metric-router';
import { openCalendarData, type CalendarLease } from './data';
import {
  calendarAiStatus,
  calendarDayProposal,
  calendarMenuProposal,
  loggedMealContext,
} from './proposal';
import { CalendarSurface, defineCalendarElements } from './surface';
import type { CalendarSession, CalendarModule } from './types';

export interface CalendarPanel {
  mount(host: HTMLElement, entry?: CalendarEntry | null): Promise<void>;
  detach(): void;
  suspend(): void;
  refresh(): void;
  day(date: string): Promise<void>;
  online(value: boolean): void;
  profile(row: UserProfile): void;
  back(): boolean;
  overlay(): boolean;
  free(): void;
}
export function openCalendarPanel(
  wasm: CalendarModule,
  lease: CalendarLease,
  initial: UserProfile,
  identity: () => Promise<AccountReply>,
  navigate: (route: string) => Promise<boolean>,
  changed: () => void,
  reset: () => void,
): CalendarPanel {
  const data = openCalendarData(lease);
  let handle: CalendarSession | null = null,
    attached = false;
  let mounted: HTMLElement | undefined;
  const surface = new CalendarSurface(() => handle);
  const invoke = (op: string, v?: unknown): unknown => {
    switch (op) {
      case 'identity':
        return identity();
      case 'primary':
        return pickKeyMetric(v as UserProfile)[0];
      case 'status':
        return calendarAiStatus(lease.ownerId);
      case 'day':
        return data.day(v as string);
      case 'range': {
        const { start, end } = v as { start: string; end: string };
        return data.range(start, end);
      }
      case 'totals':
        return data.totals(v as string);
      case 'catalog':
        return data.catalog();
      case 'recent':
        return data.recent(v as number);
      case 'command':
        return data.command(v as MealLogCommand);
      case 'remove':
        return data.remove(v as string);
      case 'restore':
        return data.restore(v as object);
      case 'displayText':
        return JSON.parse(
          JSON.stringify(v, (_key, value: unknown) =>
            typeof value === 'string' ? value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD') : value,
          ),
        );
      case 'loggedContext':
        return loggedMealContext(v as Parameters<typeof loggedMealContext>[0]);
      case 'menuAI':
        return calendarMenuProposal(lease, v as Parameters<typeof calendarMenuProposal>[1]);
      case 'dayAI':
        return calendarDayProposal(lease, v as Parameters<typeof calendarDayProposal>[1]);
      case 'navigate':
        return navigate(v as string);
      case 'changed':
        return changed();
      case 'reset':
        return reset();
      case 'focusAfterPaint':
        return surface.focus();
      case 'toast':
        return surface.showToast(v as string);
      case 'openPicker':
        return surface.openPicker(v as { id: number });
      case 'closePicker':
        return surface.closePicker(v as number);
      case 'showServings':
        return surface.showServings(v as { servings: number });
      case 'closeServings':
        return surface.closeServings();
      case 'setUndoTimer':
        return surface.setUndo(v as { id: number; ms: number });
      case 'clearUndoTimer':
        return surface.clearUndo(v as number);
      default:
        throw Error('Unknown Calendar operation.');
    }
  };
  handle = wasm.openStandaloneCalendar(
    lease.ownerId,
    lease.generation,
    JSON.stringify(initial),
    localIsoDate(),
    invoke,
  );
  return {
    async mount(host, entry) {
      defineCalendarElements();
      if (mounted !== host) {
        handle!.attach(host);
        mounted = host;
      } else handle!.activate();
      surface.attach(host);
      attached = true;
      await handle!.enter(entry ?? null);
    },
    suspend() {
      attached = false;
      surface.detach();
      handle?.suspend();
    },
    detach() {
      attached = false;
      mounted = undefined;
      surface.detach();
      handle?.detach();
    },
    refresh() {
      if (attached) void handle?.invalidate().catch(() => undefined);
    },
    day(date) {
      return handle?.day(date) ?? Promise.resolve();
    },
    online(connected) {
      handle?.online(connected);
    },
    profile(row) {
      handle?.profile(JSON.stringify(row));
    },
    overlay() {
      return Boolean(handle?.overlayKind());
    },
    back() {
      return handle?.back() ?? false;
    },
    free() {
      attached = false;
      const old = handle;
      handle = null;
      surface.dispose();
      old?.free();
    },
  };
}
