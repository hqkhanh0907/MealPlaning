import { defineCustomElement as header } from '@ionic/core/components/ion-header';
import { defineCustomElement as toolbar } from '@ionic/core/components/ion-toolbar';
import { defineCustomElement as title } from '@ionic/core/components/ion-title';
import { defineCustomElement as buttons } from '@ionic/core/components/ion-buttons';
import { defineCustomElement as button } from '@ionic/core/components/ion-button';
import { defineCustomElement as content } from '@ionic/core/components/ion-content';
import { addIcons } from 'ionicons';
import { defineCustomElement as icon } from 'ionicons/components/ion-icon';
import {
  addOutline,
  closeCircleOutline,
  closeOutline,
  createOutline,
  ellipsisVertical,
  nutritionOutline,
  restaurantOutline,
  searchOutline,
  settingsOutline,
  sparklesOutline,
  trashOutline,
} from 'ionicons/icons';
import { retainManagement, releaseManagement } from './resident';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { ManagementTab } from '../../../../core/repositories/management-list-rows';
import { managementData, type ManagementData, type ManagementLease } from './data';

interface Session {
  enter(): Promise<void>;
  action(kind: string, value: string): Promise<void>;
  back(): boolean;
  detach(): void;
  free(): void;
  snapshot(): string;
}
interface View {
  update(json: string): void;
  free(): void;
}
interface Snapshot {
  catalog: unknown;
  overlay: unknown;
}
interface Module {
  openStandaloneManagement(
    categories: string,
    bridge: (op: string, json: string) => unknown,
  ): Session;
  mountManagement(
    root: HTMLElement,
    kind: string,
    json: string,
    action: (a: { type: string; value: string }) => void,
  ): View;
  mountManagementDialog(
    root: HTMLElement,
    json: string,
    action: (a: { type: string; value: string }) => void,
  ): View;
}
export interface ManagementPanel {
  attach(root: HTMLElement): void;
  enter(): Promise<void>;
  invalidate(): Promise<void>;
  detach(): void;
  back(): boolean;
  hasOverlay(): boolean;
  connect(
    go: (path: string) => Promise<boolean>,
    onRemoved: (tab: ManagementTab, id: string) => void,
  ): () => void;
  dispose(): void;
}
export async function createManagementPanel(
  lease: ManagementLease,
  navigate: (url: string) => Promise<boolean>,
  changed: (tab: ManagementTab, id: string) => void,
  data: ManagementData = managementData(lease),
): Promise<ManagementPanel> {
  const module = (await loadLeptosModule()) as unknown as Module;
  if (
    typeof module.openStandaloneManagement !== 'function' ||
    typeof module.mountManagement !== 'function' ||
    typeof module.mountManagementDialog !== 'function'
  )
    throw Error('Management module unavailable.');
  [header, toolbar, title, buttons, button, content, icon].forEach((define) => define());
  addIcons({
    addOutline,
    closeCircleOutline,
    closeOutline,
    createOutline,
    ellipsisVertical,
    nutritionOutline,
    restaurantOutline,
    searchOutline,
    settingsOutline,
    sparklesOutline,
    trashOutline,
  });
  let list: View | undefined,
    dialog: View | undefined,
    frame: HTMLElement | undefined,
    alive = true;
  let slot:
    | {
        go: (path: string) => Promise<boolean>;
        onRemoved: (tab: ManagementTab, id: string) => void;
      }
    | undefined;
  const pendingRemovals = new Map<string, (tab: ManagementTab, id: string) => void>();
  let expired = false;
  const expire = (): void => {
    if (expired) return;
    expired = true;
    if (frame) {
      frame.hidden = true;
      frame.setAttribute('aria-hidden', 'true');
      frame.remove();
    }
    lease.expire?.();
  };
  const current = (): boolean => {
    if (!alive || expired) return false;
    if (!lease.isCurrent()) {
      expire();
      return false;
    }
    return true;
  };
  const checked = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (
        (typeof code === 'string' && /_(session_changed|session_revoked)$/.test(code)) ||
        (error instanceof Error && /^(Catalog|Database) account changed\.$/.test(error.message))
      ) {
        expire();
      } else if (typeof code === 'string' && code.endsWith('_session_required')) {
        const identity =
          lease.identity ??
          (await import('../../../../core/signed-in/native-platform')).nativeSignedInPlatform
            .identity;
        const reply = await identity();
        if (
          'identity' in reply &&
          (!('generation' in reply) ||
            reply.identity.id !== lease.ownerId ||
            reply.generation !== lease.generation)
        )
          expire();
      }
      throw error;
    }
  };
  function bridge(op: string, json: string): unknown {
    if (op === 'current') return current();
    if (!current()) throw Error('Catalog account changed.');
    if (op === 'render') {
      const { catalog, overlay } = JSON.parse(json) as Snapshot;
      list?.update(JSON.stringify(catalog));
      dialog?.update(JSON.stringify(overlay));
      return;
    }
    const args = JSON.parse(json) as { tab: ManagementTab; query: string; id: string; url: string };
    switch (op) {
      case 'list':
        return checked(() => data.list(args.tab, args.query));
      case 'count':
        return checked(() => data.count(args.tab, args.id));
      case 'remove': {
        if (slot) pendingRemovals.set(args.tab + '|' + args.id, slot.onRemoved);
        return checked(() => data.remove(args.tab, args.id));
      }
      case 'exists':
        return checked(async () => {
          const exists = await data.exists(args.tab, args.id);
          if (exists) pendingRemovals.delete(args.tab + '|' + args.id);
          return exists;
        });
      case 'navigate':
        return (slot?.go ?? navigate)(args.url);
      case 'changed': {
        const key = args.tab + '|' + args.id,
          update = pendingRemovals.get(key) ?? slot?.onRemoved;
        pendingRemovals.delete(key);
        update?.(args.tab, args.id);
        return changed(args.tab, args.id);
      }
      default:
        throw Error('Unknown management operation.');
    }
  }
  const session = module.openStandaloneManagement(
    JSON.stringify(['Tất cả', ...INGREDIENT_CATEGORIES]),
    bridge,
  );
  function detach(): void {
    if (!alive) return;
    session.detach();
    list?.free();
    dialog?.free();
    list = undefined;
    dialog = undefined;
    frame?.remove();
    frame = undefined;
  }
  const action = (a: { type: string; value: string }): void => {
    void session.action(a.type, a.value).catch(() => undefined);
  };
  const panel: ManagementPanel = {
    attach(root) {
      detach();
      if (!current()) return;
      frame = document.createElement('app-leptos-catalog');
      frame.classList.add('ion-page');
      frame.setAttribute('data-standalone-management', '');
      frame.innerHTML =
        '<ion-header><ion-toolbar><ion-title>Quản lý</ion-title><ion-buttons slot="end"><ion-button aria-label="Mở cài đặt"><ion-icon slot="icon-only" name="settings-outline"></ion-icon></ion-button></ion-buttons></ion-toolbar></ion-header><ion-content><section class="management-shell"><div appManagementView="catalog"></div><div data-management-overlays></div></section></ion-content>';
      root.append(frame);
      frame
        .querySelector('ion-button')!
        .addEventListener('click', () => action({ type: 'settings', value: '' }));
      const snapshot = JSON.parse(session.snapshot()) as Snapshot;
      list = module.mountManagement(
        frame.querySelector('[appManagementView]')!,
        'catalog',
        JSON.stringify(snapshot.catalog),
        action,
      );
      dialog = module.mountManagementDialog(
        frame.querySelector('[data-management-overlays]')!,
        JSON.stringify(snapshot.overlay),
        action,
      );
    },
    enter: () => (current() ? session.enter() : Promise.resolve()),
    invalidate: () => (current() ? session.action('retry', '') : Promise.resolve()),
    back: () => current() && session.back(),
    hasOverlay: () => {
      if (!current()) return false;
      const s = JSON.parse(session.snapshot());
      return !!(s.overlay || s.catalog.menu);
    },
    connect: (go, onRemoved) => {
      const next = { go, onRemoved };
      slot = next;
      return () => {
        if (slot === next) slot = undefined;
      };
    },
    detach,
    dispose: () => {
      if (alive) {
        detach();
        alive = false;
        slot = undefined;
        releaseManagement(panel);
        session.free();
      }
    },
  };
  retainManagement(lease, panel);
  return panel;
}
