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
  documentWorkoutRoute,
  workoutAliasRedirect,
  type TrainingRoute,
} from '../../fitness/leptos/document-route';
import type {
  TrainingModule,
  TrainingPanel,
  openTrainingPanel,
} from '../../fitness/leptos/training-panel';
import type { openSettingsPanel } from '../../settings/leptos/standalone/panel';
import { SettingsLayer } from '../../settings/leptos/standalone/document-layer';
import { settingsRoute } from '../../settings/leptos/standalone/route';
import { managementEditorRoute } from '../../management/leptos/editors/document-route';
import type { ManagementEditorLayer } from '../../management/leptos/editors/document-route-layer';
import { EditorHistory } from './editor-history';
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
  refreshReminders?(granted?: true): Promise<void>;
  profileSaved?(profile: UserProfile): void;
}
type Prepare = (input: DashboardEntrance, events: DashboardEvents) => Promise<DocumentServices>;
interface Attached {
  host: HTMLElement;
  go: DashboardNavigation;
  reminders?: () => Promise<void>;
}
export async function openDashboardDocument(
  wasm: StandaloneModule,
  input: DashboardEntrance,
  identity: () => Promise<AccountReply>,
  prepare: Prepare,
  createCalendar?: typeof openCalendarPanel,
  createManagement?: typeof createManagementPanel,
  createFitness?: (...args: Parameters<typeof openTrainingPanel>) => Promise<TrainingPanel>,
  createSettings?: typeof openSettingsPanel,
  EditorLayer?: typeof ManagementEditorLayer,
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
  let fitness: TrainingPanel | undefined;
  let loadingFitness: Promise<TrainingPanel> | undefined;
  let fitnessRoute: TrainingRoute = documentWorkoutRoute(location.pathname) ?? '/training/today';
  let fitnessOrigin = '/tabs/dashboard';
  let navigationVersion = 0;
  let mountedDashboard: HTMLElement | undefined;
  function localTab(path: string): DocumentTab | null {
    if (createFitness && documentWorkoutRoute(path)) return 'fitness';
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
  let activeTab: DocumentTab =
    localTab(location.pathname) ??
    (EditorLayer && managementEditorRoute(location.href) ? 'management' : 'dashboard');
  const activePath = (): string => (activeTab === 'fitness' ? fitnessRoute : '/tabs/' + activeTab);
  let profile = input.profile,
    connected = true;
  let runtime: DocumentServices | undefined;
  let notifyCalendar: ((binding: string) => void) | undefined;
  let mealSavedBeforeHandoff = false;
  let missingSummary = false,
    firstVisibility = true;
  let back: Promise<{ remove(): Promise<void> } | null> | undefined;
  const editorHistory = new EditorHistory();
  let editorKey = false;
  const editors: ManagementEditorLayer | undefined = EditorLayer
    ? new EditorLayer(
        {
          ownerId: actor.id,
          generation: actor.generation,
          isCurrent: () => live && dashboardDocument.resident?.binding === binding,
          expire: () => reset(),
          identity,
        },
        {
          navigateApproved: (url, replace) => route(url, null, false, replace, true),
          backApproved: () =>
            editorHistory.back(() => route('/tabs/management', null, false, true, true)),
          changed: () => {
            calendar?.refresh();
            notifyCalendar?.(binding);
            if (management) void management.invalidate().catch(() => undefined);
          },
        },
      )
    : undefined;
  const settings: SettingsLayer | undefined = createSettings
    ? new SettingsLayer(
        () =>
          createSettings(
            {
              ownerId: actor.id,
              generation: actor.generation,
              isCurrent: () => live && dashboardDocument.resident?.binding === binding,
            },
            profile,
            {
              navigate: (path) => route(path, null),
              back: () => settings?.returnToParent(),
              profileSaved: (value) => {
                if (runtime?.profileSaved) return runtime.profileSaved(value);
                if (live && !standalone)
                  return import('./angular-navigation').then((m) => m.readSavedProfile(binding));
              },
              refreshReminders: async (granted, stillOwner = current) => {
                if (runtime?.refreshReminders) return runtime.refreshReminders(granted);
                if (live && !standalone) {
                  const angular = await import('./angular-navigation');
                  await angular.refreshRoutedReminders(binding, granted, stillOwner);
                }
              },
              replaceAccount: () => location.replace('/account'),
              reload: () => location.reload(),
            },
          ),
        (path, replace) => route(path, null, false, replace),
      )
    : undefined;
  const current = async (): Promise<boolean> => {
    const r = await identity();
    return (
      live && 'generation' in r && r.identity.id === actor.id && r.generation === actor.generation
    );
  };
  const releaseStandalone = (): void => {
    document.removeEventListener('ionBackButton', workoutHardware);
    if (back) void back.then((l) => l?.remove()).catch(() => undefined);
    back = undefined;
  };
  const dispose = (): void => {
    if (!live) return;
    live = false;
    releaseStandalone();
    runtime?.dispose();
    settings?.free();
    editors?.free();
    state.detach();
    frame?.free();
    frame = undefined;
    slot = undefined;
    calendar?.free();
    calendar = undefined;
    management?.dispose();
    management = undefined;
    fitness?.free();
    fitness = undefined;
    state.free();
    if (dashboardDocument.resident?.binding === binding) dashboardDocument.resident = null;
  };
  const reset = (): void => {
    if (!live) return;
    for (const el of document.querySelectorAll(
      '[data-rust-startup=dashboard],[data-rust-startup=calendar],[data-rust-startup=management],[data-rust-startup=fitness],[data-rust-startup=fitness-history],[data-rust-startup=settings],[data-rust-management-editor]',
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
    replace = false,
    editorApproved = false,
  ): Promise<boolean> => {
    const version = ++navigationVersion;
    if (!(await current())) {
      reset();
      return false;
    }
    if (transferring || version !== navigationVersion) return false;
    const alias = createFitness ? workoutAliasRedirect(target) : null;
    const path = alias ?? target.split(/[?#]/, 1)[0].replace(/\/$/, '');
    const kind = settingsRoute(path);
    const wasSettings = !!settings?.activeUrl;
    const wasEditor = !!editors?.activeUrl;
    const isEditor = !!editors && !!managementEditorRoute(target);
    if (standalone && editors && wasEditor && target !== editors.activeUrl && !editorApproved) {
      const approved = alreadyMoved && editorHistory.consumeApproval(target);
      if (!approved) {
        const replay = alreadyMoved ? await editorHistory.holdTraversal(target) : null;
        if ((alreadyMoved && !replay) || version !== navigationVersion) return false;
        if (!(await editors.guard(target))) return false;
        if (!live || version !== navigationVersion || !(await current())) return false;
        if (replay) {
          replay();
          return true;
        }
      }
    }
    if (alias && standalone) {
      target = alias;
      if (alreadyMoved) history.replaceState(history.state, '', target);
    }
    if (standalone && editors && wasEditor && !isEditor) {
      editors.close();
      editorHistory.clear();
    }
    if (standalone && frame && editors && isEditor) {
      if (wasSettings) settings?.close();
      try {
        return await showEditor(
          target,
          alreadyMoved ? 'pop' : replace ? 'replace' : 'push',
          version,
        );
      } catch {
        if (!(await current())) {
          reset();
          return false;
        }
        if (version !== navigationVersion) return false;
        document.documentElement.dataset['managementEditorFallback'] = 'initialization';
      }
    }
    if (standalone && frame && settings && kind) {
      try {
        return await settings.show(
          frame.app,
          target,
          kind,
          alreadyMoved ? 'pop' : replace ? 'replace' : 'push',
          () => live && standalone && version === navigationVersion,
        );
      } catch {
        if (!(await current())) {
          reset();
          return false;
        }
        if (version !== navigationVersion) return false;
        document.documentElement.dataset['settingsStartupFallback'] = 'initialization';
      }
    }
    if (standalone && settings && !kind) settings.close();
    let tab = localTab(path);
    const workout = createFitness ? documentWorkoutRoute(path) : null;
    if (standalone && tab === 'fitness' && !fitness) {
      try {
        await ensureFitness();
      } catch {
        if (!(await current())) {
          reset();
          return false;
        }
        document.documentElement.dataset['fitnessStartupFallback'] = 'initialization';
        tab = null;
      }
      if (!live || version !== navigationVersion) return false;
    }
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
    if (standalone && (createCalendar || createManagement || createFitness) && tab) {
      if (
        !wasSettings &&
        !wasEditor &&
        tab === activeTab &&
        !entry &&
        (tab !== 'fitness' || workout === fitnessRoute)
      )
        return true;
      const display = async (navState?: Record<string, string>): Promise<boolean> => {
        if (!frame || !(await current()) || version !== navigationVersion) return false;
        const source = location.pathname + location.search + location.hash;
        if (tab === 'fitness' && activeTab !== 'fitness' && !alreadyMoved) fitnessOrigin = source;
        if (!alreadyMoved) {
          if (replace || (tab === activeTab && tab !== 'fitness'))
            history.replaceState(navState ?? {}, '', target);
          else
            history.pushState(
              {
                ...navState,
                healthmateLocalTab: true,
                ...(tab === 'fitness' ? { healthmateFitnessParent: source } : {}),
              },
              '',
              target,
            );
        }
        const requested =
          tab === 'calendar' ? (takeCalendarEntry(binding, history.state) ?? null) : null;
        if (tab !== activeTab && activeTab === 'calendar') calendar?.suspend();
        if (tab !== activeTab && activeTab === 'management') management?.detach();
        if (tab !== activeTab && activeTab === 'fitness') fitness?.suspend();
        activeTab = tab;
        frame.select(tab);
        if (tab === 'calendar') {
          if (!frame.calendar) return false;
          await ensureCalendar().mount(frame.calendar, requested);
        } else if (tab === 'management') {
          if (!(await mountManagement())) return false;
        } else if (tab === 'fitness') {
          if (!workout || !frame.fitness || !fitness) return false;
          fitnessRoute = workout;
          await fitness.mount(frame.fitness, workout);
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
        const previous = alreadyMoved ? activePath() : location.href;
        const before = alreadyMoved ? null : history.state;
        // Ionic needs the source page in its outlet before Android Back can pop the destination.
        standalone = false;
        settings?.close();
        editors?.close();
        editorHistory.clear();
        state.detach();
        calendar?.detach();
        management?.detach();
        fitness?.detach();
        frame?.free();
        frame = undefined;
        mountedDashboard = undefined;
        releaseStandalone();
        runtime?.handoff();
        runtime = undefined;
        try {
          const { enterAngularRoute } = await import('./angular-navigation');
          return await enterAngularRoute(
            path,
            navState,
            alreadyMoved,
            (notify) => {
              notifyCalendar = notify;
              if (mealSavedBeforeHandoff) {
                mealSavedBeforeHandoff = false;
                notify(binding);
              }
            },
            activeTab === 'fitness' ? fitnessOrigin : undefined,
          );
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
          if (activeTab === 'dashboard') void state.visible().catch(() => undefined);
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
  const navigateFitness = async (target: string): Promise<boolean> => {
    if (!(await current())) {
      reset();
      return false;
    }
    if (!standalone && slot) return slot.go(target);
    const returning =
      target === 'back' || (fitnessRoute === '/training/session' && target === '/training/today');
    if (!returning) return route(target, null);
    const path = fitnessRoute === '/training/session' ? '/training/today' : fitnessOrigin;
    if (history.state?.healthmateFitnessParent === path && history.length > 1) {
      const popped = new Promise<boolean>((resolve) =>
        window.addEventListener(
          'popstate',
          () => {
            resolve(location.pathname + location.search + location.hash === path);
          },
          { once: true },
        ),
      );
      history.back();
      return popped;
    }
    return route(path, null, false, true);
  };
  const ensureFitness = async (): Promise<TrainingPanel | undefined> => {
    if (!createFitness) return;
    if (!fitness) {
      loadingFitness ??= createFitness(
        wasm as StandaloneModule & TrainingModule,
        {
          ownerId: actor.id,
          generation: actor.generation,
          isCurrent: () => live && dashboardDocument.resident?.binding === binding,
        },
        profile,
        identity,
        navigateFitness,
        () => {
          if (live && activeTab === 'dashboard') void state.visible().catch(() => undefined);
        },
        reset,
        async () => {
          if (!(await current())) {
            reset();
            throw Error('Workout account changed.');
          }
          if (runtime?.refreshReminders) return runtime.refreshReminders();
          if (slot?.reminders) return slot.reminders();
          throw Error('Workout notifications unavailable.');
        },
      )
        .then(async (panel) => {
          if (!(await current())) {
            panel.free();
            reset();
            throw Error('Workout account changed.');
          }
          fitness = panel;
          return panel;
        })
        .finally(() => {
          loadingFitness = undefined;
        });
    }
    return fitness ?? loadingFitness;
  };
  async function showEditor(
    target: string,
    action: 'push' | 'replace' | 'initial' | 'pop',
    version: number,
  ): Promise<boolean> {
    if (!editors || !frame) return false;
    const app = frame.app;
    const url = new URL(target, location.origin);
    const path = url.pathname + url.search + url.hash;
    const { rawGroq } = await import('../../../core/services/ai/groq-platform');
    const status = await rawGroq
      .status({ ownerId: actor.id, generation: actor.generation })
      .catch(() => ({ configured: false }));
    if (!live || !standalone || version !== navigationVersion || !(await current())) return false;
    editorKey = status.configured;
    return editors.show(
      app,
      path,
      { target: profile.target_calories, online: connected, configured: editorKey },
      () => live && standalone && version === navigationVersion,
      () => editorHistory.record(path, action),
    );
  }
  function workoutHardware(event: Event): void {
    if (!live || !standalone || transferring) return;
    if (editors?.activeUrl) {
      (
        event as CustomEvent<{ register(priority: number, handler: () => void): void }>
      ).detail.register(99, () => editors.back());
      return;
    }
    if (settings?.activeUrl) {
      (
        event as CustomEvent<{ register(priority: number, handler: () => void): void }>
      ).detail.register(99, () => settings.back());
      return;
    }
    if (activeTab !== 'fitness') return;
    (
      event as CustomEvent<{ register(priority: number, handler: () => void): void }>
    ).detail.register(99, () => {
      if (!fitness?.back()) void navigateFitness('back');
    });
  }
  const mountCold = async (): Promise<void> => {
    frame = mountDashboardHost(
      wasm,
      (path) => {
        void route(path, null);
      },
      !!createCalendar,
      !!createManagement,
      !!createFitness,
    );
    frame.select(activeTab);
    const kind = settingsRoute(location.pathname);
    if (editors && managementEditorRoute(location.href)) {
      if (
        !(await showEditor(location.href, 'initial', navigationVersion)) &&
        live &&
        standalone &&
        !navigationVersion
      )
        throw Error('Management editor could not open.');
    } else if (kind && settings) {
      const shown = await settings.show(
        frame.app,
        location.pathname + location.search + location.hash,
        kind,
        'initial',
        () => live && standalone,
      );
      if (!shown) throw Error('Settings could not open.');
    } else if (activeTab === 'calendar' && frame.calendar) {
      await ensureCalendar().mount(
        frame.calendar,
        takeCalendarEntry(binding, history.state) ?? null,
      );
    } else if (activeTab === 'management') {
      const mounted = await mountManagement();
      if (!live || !standalone) return;
      if (!mounted && activeTab === 'management') throw Error('Management could not open.');
    } else if (activeTab === 'fitness') {
      const panel = await ensureFitness();
      if (!panel || !frame.fitness) throw Error('Fitness could not open.');
      await panel.mount(frame.fitness, fitnessRoute);
    } else {
      state.attach(frame.page);
      mountedDashboard = frame.page;
    }
    if (createFitness || settings || editors)
      document.addEventListener('ionBackButton', workoutHardware);
    back = App.addListener('backButton', ({ canGoBack }) => {
      if (!live || !standalone || transferring) return;
      if (settings?.activeUrl || editors?.activeUrl) return;
      if (activeTab === 'calendar' && calendar?.back()) return;
      if (activeTab === 'management' && management?.hasOverlay() && management.back()) return;
      // Capacitor also dispatches a document event. Ionic handles it once, with overlays first.
      if (activeTab === 'fitness') return;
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
    mountFitness: createFitness
      ? async (host, target, go, stillWanted, reminders) => {
          if (!(await current())) {
            reset();
            return null;
          }
          if (!stillWanted() || !host.isConnected) return null;
          standalone = false;
          activeTab = 'fitness';
          fitnessRoute = target;
          state.detach();
          calendar?.detach();
          slot = { host, go, reminders };
          const panel = await ensureFitness();
          if (!panel || !stillWanted() || !host.isConnected) return null;
          await panel.mount(host, target);
          return panel;
        }
      : undefined,
    leave: (host) => {
      if (slot?.host === host) {
        if (activeTab === 'calendar') calendar?.detach();
        else if (activeTab === 'fitness') fitness?.detach();
        else state.detach();
        slot = undefined;
      }
    },
    dispose,
  };
  const events: DashboardEvents = {
    day: (d) => {
      if (live) settings?.day(d);
      if (live) void calendar?.day(d).catch(() => undefined);
      if (live && standalone && activeTab === 'fitness') fitness?.day(d);
      if (live && standalone && activeTab === 'dashboard') void state.day(d).catch(() => undefined);
    },
    profile: (p) => {
      if (live) {
        profile = p;
        editors?.target(p.target_calories);
        settings?.profile(p);
        state.profile(JSON.stringify(p));
        calendar?.profile(p);
        if (standalone && activeTab === 'fitness') fitness?.profile(p);
      }
    },
    online: (v) => {
      if (live) {
        connected = v;
        editors?.availability(v, editorKey);
        state.online(v);
        calendar?.online(v);
        fitness?.online(v);
      }
    },
    restored: () => {
      if (live && activeTab === 'dashboard') void state.restored().catch(() => undefined);
    },
    changed: () => {
      if (live && standalone) {
        if (editors?.activeUrl) void editors.refresh().catch(() => undefined);
        else if (activeTab === 'calendar') calendar?.refresh();
        else if (activeTab === 'management') void management?.invalidate().catch(() => undefined);
        else if (activeTab === 'fitness') fitness?.refresh();
        else void state.visible().catch(() => undefined);
      }
    },
    reset,
  };
  try {
    runtime = await prepare(input, events);
    if (!(await current())) throw Error('Tài khoản đã thay đổi.');
    const isPushed =
      (settings && settingsRoute(location.pathname)) ||
      (editors && managementEditorRoute(location.href));
    const initialRoute = isPushed ? location.pathname : activePath();
    const alias = createFitness ? workoutAliasRedirect(location.pathname) : null;
    if (alias) history.replaceState(history.state, '', alias);
    else if (location.pathname !== initialRoute)
      history.replaceState(history.state, '', initialRoute + location.search + location.hash);
    await mountCold();
    runtime?.start();
    if (standalone && activeTab === 'dashboard' && !settings?.activeUrl && !editors?.activeUrl)
      await state.visible();
    if (standalone && runtime && missingSummary) {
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
      const pushed = editors?.activeUrl ?? settings?.activeUrl;
      if (
        pushed
          ? location.pathname + location.search + location.hash !== pushed
          : location.pathname !== activePath()
      ) {
        void route(location.pathname + location.search + location.hash, null, true);
        return;
      }
      if (pushed) return;
      if (activeTab === 'calendar') calendar?.refresh();
      else if (activeTab === 'management') void management?.invalidate().catch(() => undefined);
      else if (activeTab === 'fitness') fitness?.refresh();
      else void state.visible().catch(() => undefined);
    },
    free: dispose,
  };
}
