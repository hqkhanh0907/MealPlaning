import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { LocalNotifications } from '@capacitor/local-notifications';
import { loadLeptosModule, type LeptosModule } from './app/core/leptos-module';
import { standaloneCalendarEnabled } from './app/features/calendar/leptos/standalone/enabled';
import { standaloneManagementEnabled } from './app/features/management/leptos/standalone/enabled';
import { standaloneFitnessEnabled } from './app/features/fitness/leptos/standalone/enabled';
import { standaloneFitnessHistoryEnabled } from './app/features/fitness/leptos/history-standalone/enabled';
import { standaloneFitnessLibraryEnabled } from './app/features/fitness/leptos/library-standalone/enabled';
import { standaloneFitnessPlansEnabled } from './app/features/fitness/leptos/plans-standalone/enabled';
import { documentWorkoutRoute } from './app/features/fitness/leptos/document-route';
import { standaloneSettingsEnabled } from './app/features/settings/leptos/standalone/enabled';
import { settingsRoute } from './app/features/settings/leptos/standalone/route';
import {
  managementEditorRoute,
  standaloneManagementEditorsEnabled,
} from './app/features/management/leptos/editors/document-route';
import { standaloneDashboardEnabled } from './app/features/dashboard/leptos/enabled';
import type { DashboardEntrance } from './app/features/dashboard/leptos/document';
import type { StandaloneModule } from './app/features/dashboard/leptos/standalone-types';
import { environment } from './environments/environment';

interface StartupHandle {
  visible(): void;
  free(): void;
}
type Bridge = (name: string, data?: unknown) => unknown;
interface StartupModule extends LeptosModule {
  startAndroidAccount(bridge: Bridge): Promise<StartupHandle | undefined>;
}

async function mountHost(onboarding = false): Promise<HTMLElement> {
  const [{ initialize }, app, content] = await Promise.all([
    import('@ionic/core/components'),
    import('@ionic/core/components/ion-app.js'),
    import('@ionic/core/components/ion-content.js'),
  ]);
  document.documentElement.classList.add('ion-ce');
  initialize();
  app.defineCustomElement();
  content.defineCustomElement();
  const shell = document.createElement('ion-app');
  const page = document.createElement(onboarding ? 'app-leptos-onboarding' : 'app-leptos-account');
  page.className = 'ion-page';
  page.dataset['rustStartup'] = onboarding ? 'onboarding' : 'account';
  const scroll = document.createElement('ion-content');
  scroll.className = 'account-content';
  const host = document.createElement('div');
  scroll.append(host);
  if (!onboarding) page.append(scroll);
  shell.append(page);
  document.querySelector('app-root')!.replaceChildren(shell);
  delete document.documentElement.dataset['theme'];
  return onboarding ? page : host;
}

async function launch(): Promise<void> {
  if (Capacitor.getPlatform() === 'android') {
    try {
      const wasm = (await loadLeptosModule()) as StartupModule;
      const { nativeAuthPort: auth } = await import('./app/core/account/native-auth-port');
      let onboarding:
        | typeof import('./app/features/onboarding/leptos/startup-platform')
        | undefined;
      const bridge: Bridge = (name, data) => {
        switch (name) {
          case 'capability':
            return auth.capability();
          case 'identity':
            return auth.identity();
          case 'hasLegacy':
            return Object.hasOwn(localStorage, 'mealplan.session.v1');
          case 'dashboardStart':
            if (
              !standaloneDashboardEnabled ||
              (location.pathname.replace(/\/$/, '') === '/tabs/calendar' &&
                !standaloneCalendarEnabled) ||
              (location.pathname.replace(/\/$/, '') === '/tabs/management' &&
                !standaloneManagementEnabled) ||
              (location.pathname.startsWith('/training/') && !standaloneFitnessEnabled) ||
              (location.pathname.replace(/\/$/, '') === '/training/plans' &&
                !standaloneFitnessPlansEnabled) ||
              (location.pathname.replace(/\/$/, '') === '/training/exercises' &&
                !standaloneFitnessLibraryEnabled) ||
              (documentWorkoutRoute(location.pathname, true) === '/training/history' &&
                (!standaloneFitnessEnabled || !standaloneFitnessHistoryEnabled)) ||
              (settingsRoute(location.pathname) !== null && !standaloneSettingsEnabled) ||
              (location.pathname.replace(/\/$/, '').startsWith('/tabs/management/') &&
                (!standaloneManagementEditorsEnabled || !managementEditorRoute(location.href)))
            )
              return;
            return import('./app/features/dashboard/leptos/entry').then((m) =>
              m.enterDashboard(
                wasm as StartupModule & StandaloneModule,
                data as DashboardEntrance,
                () => auth.identity(),
              ),
            );
          case 'host':
            return mountHost();
          case 'path':
            return location.pathname;
          case 'accountUrl':
            history.replaceState(history.state, '', '/account');
            return;
          case 'forgetIdentity':
            localStorage.removeItem('mealplan.account.v2');
            return;
          case 'splash':
            return SplashScreen.hide();
          case 'cancel':
            return LocalNotifications.cancel({
              notifications: (data as number[]).map((id) => ({ id })),
            });
          case 'authenticate':
            return auth.authenticate({
              ...(data as { username: string; password: string; name?: string }),
              databasePrefix: environment.dbName.replace(/\.db$/, ''),
            });
          case 'home':
            location.replace('/');
            return;
          default: {
            const invoke = (module: NonNullable<typeof onboarding>): unknown =>
              module.onboardingOperation(
                name,
                data,
                () => auth.identity(),
                () => mountHost(true),
              );
            if (onboarding) return invoke(onboarding);
            return import('./app/features/onboarding/leptos/startup-platform').then((module) => {
              onboarding = module;
              return invoke(module);
            });
          }
        }
      };
      const handle = await wasm.startAndroidAccount(bridge);
      if (handle) {
        const stopWizard =
          onboarding && 'back' in handle
            ? onboarding.watchOnboarding(
                handle as StartupHandle & Parameters<typeof onboarding.watchOnboarding>[0],
              )
            : undefined;
        const visible = (): void => {
          if (!document.hidden) handle.visible();
        };
        document.addEventListener('visibilitychange', visible);
        window.addEventListener('pageshow', visible);
        window.addEventListener('popstate', visible);
        const hide = (event: PageTransitionEvent): void => {
          if (event.persisted) return;
          document.removeEventListener('visibilitychange', visible);
          window.removeEventListener('pageshow', visible);
          window.removeEventListener('popstate', visible);
          window.removeEventListener('pagehide', hide);
          stopWizard?.();
          handle.free();
        };
        window.addEventListener('pagehide', hide);
        visible();
        return;
      }
    } catch {
      /* The authenticated shell can also recover a missing native plugin or Wasm asset. */
    }
  }
  await import('./main');
}

void launch();
