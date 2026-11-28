import { defineCustomElement as backButton } from '@ionic/core/components/ion-back-button';
import { defineCustomElement as buttons } from '@ionic/core/components/ion-buttons';
import { defineCustomElement as content } from '@ionic/core/components/ion-content';
import { defineCustomElement as footer } from '@ionic/core/components/ion-footer';
import { defineCustomElement as header } from '@ionic/core/components/ion-header';
import { defineCustomElement as title } from '@ionic/core/components/ion-title';
import { defineCustomElement as toolbar } from '@ionic/core/components/ion-toolbar';
import { addIcons } from 'ionicons';
import { arrowBackOutline, checkmarkCircle, chevronDownOutline } from 'ionicons/icons';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { AccountIdentity } from '../../../../core/account/account-session';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { registerControls } from '../settings-controls';
import type { SettingsProfileData, SettingsLease } from './profile-data';
import type { SettingsKind } from '../settings-renderer';

export type SettingsEditor = Exclude<SettingsKind, 'home'>;
interface EditorState {
  today: string;
  profile: UserProfile | null;
  name: string;
}
interface EditorHost {
  profileSaved(profile: UserProfile): void | Promise<void>;
  renamed(account: AccountIdentity): void;
  back(): void | Promise<unknown>;
  navigate(path: string): void | Promise<unknown>;
}
interface EditorPanel {
  update(state: EditorState): void;
  back(): boolean;
  dispose(): void;
}

export async function mountSettingsEditorPanel(
  root: HTMLElement,
  kind: SettingsEditor,
  initial: EditorState,
  lease: SettingsLease,
  data: SettingsProfileData,
  host: EditorHost,
): Promise<EditorPanel> {
  const wasm = await loadLeptosModule();
  if (
    !('openStandaloneSettingsEditor' in wasm) ||
    typeof wasm.openStandaloneSettingsEditor !== 'function'
  )
    throw Error('Missing Settings editor');
  if (!lease.isCurrent()) throw Error('Settings account changed.');
  [backButton, buttons, content, footer, header, title, toolbar].forEach((define) => define());
  registerControls();
  addIcons({ arrowBackOutline, checkmarkCircle, chevronDownOutline });
  const page = document.createElement('app-leptos-settings-editor');
  page.className = 'ion-page';
  let active = true;
  const bridge = async (op: string, value?: unknown): Promise<unknown> => {
    if (!active || !lease.isCurrent()) throw Error('Settings editor closed.');
    switch (op) {
      case 'identity':
        return data.identity();
      case 'profile': {
        const saved = await data.update(value as Partial<UserProfile>);
        if (saved) await host.profileSaved(saved);
        return;
      }
      case 'rename': {
        const renamed = await data.rename(value as string);
        host.renamed(renamed);
        return;
      }
      case 'navigate':
        return host.navigate(value as string);
      case 'back':
        return host.back();
      default:
        throw Error('Unknown Settings editor operation.');
    }
  };
  root.append(page);
  let handle: { update(json: string): void; free(): void };
  try {
    handle = wasm.openStandaloneSettingsEditor(
      page,
      kind,
      JSON.stringify(initial),
      lease.ownerId,
      lease.generation,
      bridge,
    );
  } catch (e) {
    page.remove();
    throw e;
  }
  return {
    update(state: EditorState) {
      if (active) handle.update(JSON.stringify(state));
    },
    back() {
      if (!active || !lease.isCurrent()) return false;
      void host.back();
      return true;
    },
    dispose() {
      if (!active) return;
      active = false;
      handle.free();
      page.remove();
    },
  };
}
