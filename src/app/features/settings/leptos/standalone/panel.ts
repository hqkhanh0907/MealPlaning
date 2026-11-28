import { environment } from '../../../../../environments/environment';
import type { AccountIdentity } from '../../../../core/account/account-session';
import { openSyncController, type SyncView } from '../../../../core/account/sync-controller';
import { prepareWorkspace } from '../../../../core/account/workspace-snapshot';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { rawGroq } from '../../../../core/services/ai/groq-platform';
import { documentAccountDatabase } from '../../../../core/services/database/document-account-database';
import { localIsoDate } from '../../../../core/utils/local-date';
import type { SettingsKind } from '../settings-renderer';
import { settingsDevicePort } from './device-port';
import { mountSettingsEditorPanel } from './editor-panel';
import { mountSettingsHomePanel } from './home-panel';
import type { KeyFeedback, SettingsHomeState, SettingsHomePanel } from './home';
import { settingsProfileData, type SettingsLease } from './profile-data';

export interface SettingsNavigation {
  navigate(path: string): void | Promise<unknown>;
  back(): void | Promise<unknown>;
  profileSaved(value: UserProfile): void | Promise<void>;
  refreshReminders(granted?: true, stillOwner?: () => Promise<boolean>): Promise<void>;
  replaceAccount(): void;
  reload(): void;
}
export interface SettingsPanel {
  show(root: HTMLElement, kind: SettingsKind): Promise<void>;
  profile(value: UserProfile): void;
  day(iso: string): void;
  back(): boolean;
  suspend(): void;
  free(): void;
}
export { settingsRoute } from './route';

export async function openSettingsPanel(
  lease: SettingsLease,
  initial: UserProfile,
  navigation: SettingsNavigation,
): Promise<SettingsPanel> {
  const wasm = await loadLeptosModule();
  let live = true,
    visit = 0;
  const current = (): boolean => live && lease.isCurrent();
  const binding = {
    ownerId: lease.ownerId,
    generation: lease.generation,
    key: JSON.stringify([lease.ownerId, lease.generation]),
  };
  const data = settingsProfileData({ ...lease, isCurrent: current });
  let account: AccountIdentity = (await data.identity()).identity;
  let profile = initial,
    today = localIsoDate();
  let configured = false,
    workoutEnabled = localStorage.getItem('mealplan.workout-reminder.v1:' + lease.ownerId) === '1';
  let view: SyncView = { status: 'idle', reason: '', lastSync: null, workoutConflict: null };
  let home: SettingsHomePanel | undefined,
    editor: Awaited<ReturnType<typeof mountSettingsEditorPanel>> | undefined;
  const homeRoot = document.createElement('div');
  homeRoot.className = 'ion-page';
  const snapshot = (): SettingsHomeState => ({
    account,
    generation: lease.generation,
    profile,
    today,
    version: environment.appVersion,
    sync: view,
    workoutEnabled,
    configured,
    groqSupported: true,
  });
  const update = (): void => {
    if (!current()) return;
    home?.update(snapshot());
    editor?.update({ profile, today, name: account.name });
  };
  const database = documentAccountDatabase(
    environment.dbName.replace(/\.db$/, '') + '_' + lease.ownerId,
    lease.ownerId,
    lease.generation,
  );
  const sync = openSyncController(
    {
      binding: () => (current() ? binding : null),
      required: () => true,
      schemaReady: () => database.workspaceSchemaReady,
      prepare: async () => {
        await data.identity();
        await database.initialize();
        await data.identity();
        if (!database.workspaceSchemaReady) await prepareWorkspace(database);
      },
      online: () => navigator.onLine,
      publish: (value) => {
        view = value;
        update();
      },
      reload: () => {
        if (current()) navigation.reload();
      },
    },
    undefined,
    wasm,
  );
  if (!sync) throw Error('Missing account sync controller.');
  const profileSaved = async (value: UserProfile): Promise<void> => {
    if (!current()) return;
    profile = value;
    update();
    await navigation.profileSaved(value);
  };
  const port = settingsDevicePort({ ...lease, isCurrent: current }, data, {
    ...navigation,
    sync,
    profileSaved,
    workoutEnabled: (value) => {
      workoutEnabled = value;
      update();
    },
  });
  let initialization: Promise<void> | null = null;
  let credentialRevision = 0;
  const refreshKey = async (): Promise<void> => {
    const request = ++credentialRevision;
    const value = await rawGroq
      .status({ ownerId: lease.ownerId, generation: lease.generation })
      .then(
        (s) => s.configured,
        () => false,
      );
    if (current() && request === credentialRevision) {
      configured = value;
      update();
    }
  };
  const keyAction = async (action: typeof port.configureGroq): Promise<KeyFeedback> => {
    const request = ++credentialRevision;
    const result = await action();
    if (current() && request === credentialRevision) {
      configured = result.configured;
      update();
    }
    return result;
  };
  const homePort = {
    ...port,
    configureGroq: () => keyAction(port.configureGroq),
    removeGroq: () => keyAction(port.removeGroq),
    refreshStatus: async (): Promise<void> => {
      if (initialization) {
        await initialization;
        if (current()) await sync.refreshStatus(true);
      } else {
        initialization = sync.initialize(false).catch((error: unknown) => {
          initialization = null;
          throw error;
        });
        await initialization;
      }
    },
  };
  const suspend = (): void => {
    visit++;
    editor?.dispose();
    editor = undefined;
    home?.dispose();
    home = undefined;
    homeRoot.remove();
  };
  return {
    async show(root, kind) {
      const token = ++visit;
      if (kind !== 'home') home?.suspend();
      editor?.dispose();
      editor = undefined;
      homeRoot.remove();
      const restored = await data.identity();
      if (!current() || visit !== token) return;
      account = restored.identity;
      if (kind === 'home') {
        root.append(homeRoot);
        if (!home) {
          const next = await mountSettingsHomePanel(homeRoot, snapshot(), homePort);
          if (!current() || visit !== token) {
            next.dispose();
            return;
          }
          home = next;
        }
        update();
        await Promise.all([home.enter(), refreshKey()]);
      } else {
        const next = await mountSettingsEditorPanel(
          root,
          kind,
          { profile, today, name: account.name },
          { ...lease, isCurrent: () => current() && token === visit },
          data,
          {
            ...navigation,
            profileSaved,
            renamed: (value) => {
              if (!current()) return;
              account = value;
              update();
            },
          },
        );
        if (!current() || visit !== token) next.dispose();
        else editor = next;
      }
    },
    profile(value) {
      profile = value;
      update();
    },
    day(iso) {
      today = iso;
      update();
    },
    back: () =>
      current() && (editor ? editor.back() : Boolean(homeRoot.isConnected && home?.back())),
    suspend,
    free() {
      if (!live) return;
      live = false;
      suspend();
      sync.free();
    },
  };
}
