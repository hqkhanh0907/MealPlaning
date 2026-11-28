import type { CalendarModule } from '../../calendar/leptos/standalone/types';
import type { openCalendarPanel, CalendarPanel } from '../../calendar/leptos/standalone/panel';
import type {
  createManagementPanel,
  ManagementPanel,
} from '../../management/leptos/standalone/panel';
import { dashboardDocument, type DashboardNavigation } from './resident';
import type { UserProfile } from '../../../core/models/user-profile.model';
import { App } from '@capacitor/app';
import type { AccountReply } from '../../../core/account/account-auth-port';
import {
  takeCalendarEntry,
  openCalendarEntry,
  type CalendarEntry,
} from '../../../core/account/calendar-navigation';
import { dashboardElements, mountDashboardHost } from './standalone-host';
import { standaloneOperations } from './standalone-platform';
import type { DashboardActor, DocumentTab, StandaloneModule } from './standalone-types';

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
  createCalendar?: typeof openCalendarPanel,
  createManagement?: typeof createManagementPanel,
): Promise<{ visible(): void; free(): void }> {
  const actor: DashboardActor = { id: input.ownerId, generation: input.generation };
  const binding = JSON.stringify([actor.id, actor.generation]);
  dashboardDocument.resident?.dispose();
  let live = true,
    standalone = true,
    transferring = false,
    frame: ReturnType<typeof mountDashboardHost> | undefined,
    slot: Attached | undefined;
  let calendar: CalendarPanel | undefined;
  let management: ManagementPanel | undefined;
  let loadingManagement: Promise<ManagementPanel> | undefined;
  let navigationVersion = 0;
  let mountedDashboard: HTMLElement | undefined;
  function localTab(path: string): DocumentTab | null {
    switch (path.replace(/\/$/, '')) {
      case '/tabs/dashboard':
        return 'dashboard';
      case '/tabs/calendar':
        return createCalendar ? 'calendar' : null;
      case '/tabs/management':
        return createManagement ? 'management' : null;
      default:
        return null;
    }
  }
  let activeTab: DocumentTab = localTab(location.pathname) ?? 'dashboard';
  let profile = input.profile,
    connected = true;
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
    calendar?.free();
    calendar = undefined;
    management?.dispose();
    management = undefined;
    state.free();
    if (dashboardDocument.resident?.binding === binding) dashboardDocument.resident = null;
  };
  const reset = (): void => {
    if (!live) return;
    for (const el of document.querySelectorAll(
      '[data-rust-startup=dashboard],[data-rust-startup=calendar],[data-rust-startup=management]',
    ))
      el.setAttribute('hidden', '');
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
    const version = ++navigationVersion;
    if (!(await current())) {
      reset();
      return false;
    }
    if (transferring || version !== navigationVersion) return false;
    const path = target.split(/[?#]/, 1)[0].replace(/\/$/, '');
    let tab = localTab(path);
    if (standalone && tab === 'management' && !management) {
      try {
        await ensureManagement();
      } catch {
        if (!(await current())) {
          reset();
          return false;
        }
        document.documentElement.dataset['managementStartupFallback'] = 'initialization';
        tab = null;
      }
      if (!live || version !== navigationVersion) return false;
    }
    if (standalone && (createCalendar || createManagement) && tab) {
      if (tab === activeTab && !entry) return true;
      const display = async (navState?: Record<string, string>): Promise<boolean> => {
        if (!frame || !(await current()) || version !== navigationVersion) return false;
        if (!alreadyMoved) {
          if (tab === activeTab) history.replaceState(navState ?? {}, '', target);
          else history.pushState({ ...navState, healthmateLocalTab: true }, '', target);
        }
        const requested =
          tab === 'calendar' ? (takeCalendarEntry(binding, history.state) ?? null) : null;
        if (tab !== activeTab && activeTab === 'calendar') calendar?.suspend();
        if (tab !== activeTab && activeTab === 'management') management?.detach();
        activeTab = tab;
        frame.select(tab);
        if (tab === 'calendar') {
          if (!frame.calendar) return false;
          await ensureCalendar().mount(frame.calendar, requested);
        } else if (tab === 'management') {
          if (!(await mountManagement())) return false;
        } else {
          if (mountedDashboard !== frame.page) {
            state.attach(frame.page);
            mountedDashboard = frame.page;
          }
          await state.visible();
        }
        return (await current()) && activeTab === tab;
      };
      return entry ? ((await openCalendarEntry(binding, entry, display)) ?? false) : display();
    }
    if (target === '/tabs/dashboard' && standalone) return true;
    const go: DashboardNavigation =
      slot?.go ??
      (async (path, navState) => {
        transferring = true;
        const previous = alreadyMoved ? '/tabs/' + activeTab : location.href;
        const before = alreadyMoved ? null : history.state;
        // Ionic needs the source page in its outlet before Android Back can pop the destination.
        standalone = false;
        state.detach();
        calendar?.detach();
        management?.detach();
        frame?.free();
        frame = undefined;
        mountedDashboard = undefined;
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
          await mountCold();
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
        calendar?.refresh();
        if (notifyCalendar) notifyCalendar(binding);
        else mealSavedBeforeHandoff = true;
      },
      missingSummary: () => {
        missingSummary = true;
      },
      reset,
    }),
  );
  const ensureCalendar = (): CalendarPanel => {
    if (!calendar) {
      if (!createCalendar) throw Error('Calendar is unavailable.');
      calendar = createCalendar(
        wasm as StandaloneModule & CalendarModule,
        {
          ownerId: actor.id,
          generation: actor.generation,
          isCurrent: () => live && dashboardDocument.resident?.binding === binding,
        },
        profile,
        identity,
        (target) => route(target, null),
        () => {
          if (notifyCalendar) notifyCalendar(binding);
          else mealSavedBeforeHandoff = true;
          if (!transferring && activeTab === 'dashboard')
            void state.visible().catch(() => undefined);
        },
        reset,
      );
      calendar.online(connected);
    }
    return calendar;
  };
  const ensureManagement = async (): Promise<ManagementPanel | undefined> => {
    if (!createManagement) return;
    if (!management) {
      loadingManagement ??= createManagement(
        {
          ownerId: actor.id,
          generation: actor.generation,
          isCurrent: () => live && dashboardDocument.resident?.binding === binding,
          expire: reset,
          identity,
        },
        (path) => route(path, null),
        () => {
          calendar?.refresh();
          notifyCalendar?.(binding);
          if (!transferring && activeTab === 'dashboard')
            void state.visible().catch(() => undefined);
        },
      )
        .then(async (panel) => {
          if (!(await current())) {
            panel.dispose();
            reset();
            throw Error('Tài khoản đã thay đổi.');
          }
          management = panel;
          return panel;
        })
        .finally(() => {
          loadingManagement = undefined;
        });
    }
    return management ?? loadingManagement;
  };
  const mountManagement = async (): Promise<boolean> => {
    const host = frame?.management;
    const panel = await ensureManagement();
    if (!standalone || activeTab !== 'management' || !host?.isConnected || !panel) return false;
    panel.attach(host);
    await panel.enter();
    return live && activeTab === 'management' && host.isConnected;
  };
  const mountCold = async (): Promise<void> => {
    frame = mountDashboardHost(
      wasm,
      (path) => {
        void route(path, null);
      },
      !!createCalendar,
      !!createManagement,
    );
    frame.select(activeTab);
    if (activeTab === 'calendar' && frame.calendar) {
      await ensureCalendar().mount(
        frame.calendar,
        takeCalendarEntry(binding, history.state) ?? null,
      );
    } else if (activeTab === 'management') {
      if (!(await mountManagement())) throw Error('Management could not open.');
    } else {
      state.attach(frame.page);
      mountedDashboard = frame.page;
    }
    back = App.addListener('backButton', ({ canGoBack }) => {
      if (!live || !standalone || transferring) return;
      if (activeTab === 'calendar' && calendar?.back()) return;
      if (activeTab === 'management' && management?.hasOverlay() && management.back()) return;
      if (standalone && history.state?.healthmateLocalTab) return;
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
      activeTab = 'dashboard';
      calendar?.detach();
      dashboardElements();
      slot = { host, go };
      state.attach(host);
      await state.visible();
      return true;
    },
    mountCalendar: createCalendar
      ? async (host, go, stillWanted, entry, context) => {
          if (!(await current())) {
            reset();
            return null;
          }
          if (!stillWanted() || !host.isConnected) return null;
          standalone = false;
          activeTab = 'calendar';
          state.detach();
          slot = { host, go };
          const panel = ensureCalendar();
          const present = context();
          if (!present.profile || !present.profile.onboarding_completed) {
            reset();
            return null;
          }
          panel.profile(present.profile);
          panel.online(present.online);
          await panel.day(present.day);
          if (!stillWanted() || !host.isConnected) return null;
          await panel.mount(host, entry);
          return panel;
        }
      : undefined,
    leave: (host) => {
      if (slot?.host === host) {
        if (activeTab === 'calendar') calendar?.detach();
        else state.detach();
        slot = undefined;
      }
    },
    dispose,
  };
  const events: DashboardEvents = {
    day: (d) => {
      if (live) void calendar?.day(d).catch(() => undefined);
      if (live && standalone && activeTab === 'dashboard') void state.day(d).catch(() => undefined);
    },
    profile: (p) => {
      if (live) {
        profile = p;
        state.profile(JSON.stringify(p));
        calendar?.profile(p);
      }
    },
    online: (v) => {
      if (live) {
        connected = v;
        state.online(v);
        calendar?.online(v);
      }
    },
    restored: () => {
      if (live && activeTab === 'dashboard') void state.restored().catch(() => undefined);
    },
    changed: () => {
      if (live && standalone) {
        if (activeTab === 'calendar') calendar?.refresh();
        else if (activeTab === 'management') void management?.invalidate().catch(() => undefined);
        else void state.visible().catch(() => undefined);
      }
    },
    reset,
  };
  try {
    runtime = await prepare(input, events);
    if (!(await current())) throw Error('Tài khoản đã thay đổi.');
    const initialRoute = '/tabs/' + activeTab;
    if (location.pathname !== initialRoute)
      history.replaceState(history.state, '', initialRoute + location.search + location.hash);
    await mountCold();
    runtime.start();
    if (activeTab === 'dashboard') await state.visible();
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
      if (location.pathname !== '/tabs/' + activeTab) {
        void route(location.pathname + location.search + location.hash, null, true);
        return;
      }
      if (activeTab === 'calendar') calendar?.refresh();
      else if (activeTab === 'management') void management?.invalidate().catch(() => undefined);
      else void state.visible().catch(() => undefined);
    },
    free: dispose,
  };
}
