import { dashboardDocument, type DashboardNavigation } from './resident';
import type { UserProfile } from '../../../core/models/user-profile.model';
import { App } from '@capacitor/app';
import type { AccountReply } from '../../../core/account/account-auth-port';
import { openCalendarEntry, type CalendarEntry } from '../../../core/account/calendar-navigation';
import { dashboardElements, mountDashboardHost } from './standalone-host';
import { standaloneOperations } from './standalone-platform';
import type { DashboardActor, StandaloneModule } from './standalone-types';

export interface DashboardEntrance {
  ownerId: string;
  generation: string;
  profile: UserProfile;
  prepared: boolean;
}
export interface DashboardEvents {
  day(iso: string): void;
  profile(row: UserProfile): void;
  online(value: boolean): void;
  restored(): void;
  changed(): void;
  reset(): void;
}
export interface DocumentServices {
  start(): void;
  handoff(): void;
  dispose(): void;
}
type Prepare = (input: DashboardEntrance, events: DashboardEvents) => Promise<DocumentServices>;
interface Attached {
  host: HTMLElement;
  go: DashboardNavigation;
}
export async function openDashboardDocument(
  wasm: StandaloneModule,
  input: DashboardEntrance,
  identity: () => Promise<AccountReply>,
  prepare: Prepare,
): Promise<{ visible(): void; free(): void }> {
  const actor: DashboardActor = { id: input.ownerId, generation: input.generation };
  const binding = JSON.stringify([actor.id, actor.generation]);
  dashboardDocument.resident?.dispose();
  let live = true,
    standalone = true,
    transferring = false,
    frame: ReturnType<typeof mountDashboardHost> | undefined,
    slot: Attached | undefined;
  let runtime: DocumentServices | undefined;
  let notifyCalendar: ((binding: string) => void) | undefined;
  let mealSavedBeforeHandoff = false;
  let missingSummary = false,
    firstVisibility = true;
  let back: Promise<{ remove(): Promise<void> } | null> | undefined;
  const current = async (): Promise<boolean> => {
    const r = await identity();
    return (
      live && 'generation' in r && r.identity.id === actor.id && r.generation === actor.generation
    );
  };
  const releaseStandalone = (): void => {
    if (back) void back.then((l) => l?.remove()).catch(() => undefined);
    back = undefined;
  };
  const dispose = (): void => {
    if (!live) return;
    live = false;
    releaseStandalone();
    runtime?.dispose();
    state.detach();
    frame?.free();
    frame = undefined;
    slot = undefined;
    state.free();
    if (dashboardDocument.resident?.binding === binding) dashboardDocument.resident = null;
  };
  const reset = (): void => {
    if (!live) return;
    document.querySelector('[data-rust-startup=dashboard]')?.setAttribute('hidden', '');
    queueMicrotask(() => {
      if (!live) return;
      dispose();
      location.replace('/');
    });
  };
  const route = async (
    target: string,
    entry: CalendarEntry | null,
    alreadyMoved = false,
  ): Promise<boolean> => {
    if (!(await current())) {
      reset();
      return false;
    }
    if (transferring) return false;
    if (target === '/tabs/dashboard' && standalone) return true;
    const go: DashboardNavigation =
      slot?.go ??
      (async (path, navState) => {
        transferring = true;
        const previous = alreadyMoved ? '/tabs/dashboard' : location.href;
        const before = alreadyMoved ? null : history.state;
        // Ionic needs a Dashboard entry in its own outlet before it can pop Settings on Android Back.
        standalone = false;
        state.detach();
        frame?.free();
        frame = undefined;
        releaseStandalone();
        runtime?.handoff();
        runtime = undefined;
        try {
          const { enterAngularRoute } = await import('./angular-navigation');
          return await enterAngularRoute(path, navState, alreadyMoved, (notify) => {
            notifyCalendar = notify;
            if (mealSavedBeforeHandoff) {
              mealSavedBeforeHandoff = false;
              notify(binding);
            }
          });
        } catch {
          if (!(await current())) {
            reset();
            return false;
          }
          history.replaceState(before, '', previous);
          standalone = true;
          runtime = await prepare({ ...input, prepared: true }, events);
          mountCold();
          runtime.start();
          void state.visible().catch(() => undefined);
          return false;
        } finally {
          transferring = false;
        }
      });
    if (entry)
      return (
        (await openCalendarEntry(binding, entry, (historyState) => go(target, historyState))) ??
        false
      );
    return go(target);
  };
  const state = wasm.openStandaloneDashboard(
    actor.id,
    actor.generation,
    JSON.stringify(input.profile),
    standaloneOperations({
      actor,
      identity,
      active: () => live && dashboardDocument.resident?.binding === binding,
      navigate: route,
      mealSaved: () => {
        if (notifyCalendar) notifyCalendar(binding);
        else mealSavedBeforeHandoff = true;
      },
      missingSummary: () => {
        missingSummary = true;
      },
      reset,
    }),
  );
  const mountCold = (): void => {
    frame = mountDashboardHost(wasm, (path) => {
      void route(path, null);
    });
    state.attach(frame.page);
    back = App.addListener('backButton', ({ canGoBack }) => {
      if (!live || !standalone || transferring) return;
      if (canGoBack) history.back();
      else void App.exitApp();
    }).catch(() => null);
  };
  dashboardDocument.resident = {
    binding,
    session: state,
    mount: async (host, go, stillWanted) => {
      if (!(await current())) {
        reset();
        return false;
      }
      if (!stillWanted() || !host.isConnected) return false;
      standalone = false;
      dashboardElements();
      slot = { host, go };
      state.attach(host);
      await state.visible();
      return true;
    },
    leave: (host) => {
      if (slot?.host === host) {
        state.detach();
        slot = undefined;
      }
    },
    dispose,
  };
  const events: DashboardEvents = {
    day: (d) => {
      if (live && standalone) void state.day(d).catch(() => undefined);
    },
    profile: (p) => {
      if (live) state.profile(JSON.stringify(p));
    },
    online: (v) => {
      if (live) state.online(v);
    },
    restored: () => {
      if (live) void state.restored().catch(() => undefined);
    },
    changed: () => {
      if (live && standalone) void state.visible().catch(() => undefined);
    },
    reset,
  };
  try {
    runtime = await prepare(input, events);
    if (!(await current())) throw Error('Tài khoản đã thay đổi.');
    if (location.pathname !== '/tabs/dashboard')
      history.replaceState(history.state, '', '/tabs/dashboard' + location.search + location.hash);
    mountCold();
    runtime.start();
    await state.visible();
    if (missingSummary) {
      runtime.handoff();
      runtime = undefined;
      throw Error('Native dashboard unavailable.');
    }
  } catch (error) {
    dispose();
    document.documentElement.dataset['dashboardStartupFallback'] = missingSummary
      ? 'summary-unavailable'
      : 'initialization';
    throw error;
  }
  return {
    visible: () => {
      if (!live || !standalone || transferring || document.hidden) return;
      if (firstVisibility) {
        firstVisibility = false;
        return;
      }
      if (location.pathname !== '/tabs/dashboard') {
        void route(location.pathname + location.search + location.hash, null, true);
        return;
      }
      void state.visible().catch(() => undefined);
    },
    free: dispose,
  };
}
