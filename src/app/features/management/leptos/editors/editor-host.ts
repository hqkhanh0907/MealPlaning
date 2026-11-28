import { toastController } from '@ionic/core';
import { defineCustomElement as header } from '@ionic/core/components/ion-header';
import { defineCustomElement as modal } from '@ionic/core/components/ion-modal';
import { defineCustomElement as alert } from '@ionic/core/components/ion-alert';
import { defineCustomElement as toast } from '@ionic/core/components/ion-toast';
import { defineCustomElement as toolbar } from '@ionic/core/components/ion-toolbar';
import { defineCustomElement as title } from '@ionic/core/components/ion-title';
import { defineCustomElement as buttons } from '@ionic/core/components/ion-buttons';
import { defineCustomElement as button } from '@ionic/core/components/ion-button';
import { defineCustomElement as back } from '@ionic/core/components/ion-back-button';
import { defineCustomElement as footer } from '@ionic/core/components/ion-footer';
import { defineCustomElement as spinner } from '@ionic/core/components/ion-spinner';
import { defineCustomElement as content } from '@ionic/core/components/ion-content';
import { defineCustomElement as icon } from 'ionicons/components/ion-icon';
import { addIcons } from 'ionicons';
import {
  chevronDownOutline,
  closeOutline,
  checkmarkOutline,
  cloudOfflineOutline,
  restaurantOutline,
  sparklesOutline,
  trashOutline,
} from 'ionicons/icons';
import type { ManagementLease } from '../standalone/data';
import { EditorSheets, type Action, type View } from './editor-surface';
import { EditorRouteGuard } from './navigation';
export interface EditorSession {
  action(kind: string, value: string): string;
  finish(token: number, ok: boolean, json: string): string;
  snapshot(): string;
  free(): void;
}
export interface EditorEffect {
  op: string;
  token: number;
  id?: string;
  value?: unknown;
  url?: string;
  message?: string;
  change?: 'save' | 'remove';
}
export interface EditorHost {
  navigate(path: string): Promise<boolean>;
  back?(): Promise<boolean>;
  changed(
    tab: 'ingredients' | 'dishes',
    id: string,
    op: 'save' | 'remove',
    updatedExisting?: boolean,
  ): void;
}
export interface EditorPanel {
  enter(): Promise<void>;
  back(): Promise<void>;
  refresh(): Promise<void>;
  target(value: number): void;
  leave(path: string): Promise<void>;
  guard(path: string): Promise<boolean>;
  availability(online: boolean, configured: boolean): void;
  dispose(): Promise<void>;
}
export interface EditorConfig {
  tab: 'ingredients' | 'dishes';
  mount(frame: HTMLElement, json: string, act: (a: Action) => void): View[];
  update(regions: View[], json: string): void;
  sheet(frame: HTMLElement, kind: string, json: string, act: (a: Action) => void): View;
  effect(e: EditorEffect): Promise<unknown>;
  availability(): Promise<boolean>;
}
export function mountEditorDocument(
  root: HTMLElement,
  lease: ManagementLease,
  host: EditorHost,
  s: EditorSession,
  config: EditorConfig,
): EditorPanel {
  [
    header,
    modal,
    alert,
    toast,
    toolbar,
    title,
    buttons,
    button,
    back,
    footer,
    spinner,
    content,
    icon,
  ].forEach((define) => define());
  addIcons({
    chevronDownOutline,
    closeOutline,
    checkmarkOutline,
    cloudOfflineOutline,
    restaurantOutline,
    sparklesOutline,
    trashOutline,
  });
  const frame = document.createElement(
    config.tab === 'ingredients' ? 'app-leptos-ingredient-edit' : 'app-leptos-dish-edit',
  );
  frame.classList.add('ion-page');
  frame.setAttribute(
    config.tab === 'ingredients' ? 'data-standalone-ingredient' : 'data-standalone-recipe',
    '',
  );
  root.append(frame);
  document.body.classList.add('edit-overlay-open');
  function removeFrame(): void {
    frame.remove();
    if (
      !document.querySelector(
        '[data-standalone-ingredient],[data-standalone-recipe],app-ingredient-edit.ion-page:not(.ion-page-hidden),app-dish-edit.ion-page:not(.ion-page-hidden)',
      )
    )
      document.body.classList.remove('edit-overlay-open');
  }
  let alive = true,
    expired = false,
    flash: HTMLIonToastElement | undefined;
  let regions: View[] = [];
  const guard = new EditorRouteGuard();
  const isCurrent = (): boolean => {
    if (!alive || expired) return false;
    if (!lease.isCurrent()) {
      expire();
      return false;
    }
    return true;
  };
  function expire(): void {
    if (expired) return;
    expired = true;
    guard.cancel();
    frame.hidden = true;
    removeFrame();
    void sheet.dispose();
    void flash?.dismiss();
    lease.expire?.();
  }
  const dispatch = (a: Action): void => {
    void act(a.type, a.value).catch(() => undefined);
  };
  const sheet = new EditorSheets(frame, isCurrent, dispatch, config.sheet);
  function render(): void {
    if (!isCurrent()) return;
    const raw = s.snapshot();
    if (!regions.length) {
      regions = config.mount(frame, raw, dispatch);
    } else {
      config.update(regions, raw);
    }
    sheet.update(raw);
  }
  async function show(message: string): Promise<void> {
    const el = await toastController.create({
      message,
      duration: 2400,
      position: 'bottom',
      color: 'medium',
    });
    if (!isCurrent()) {
      el.remove();
      return;
    }
    const old = flash;
    flash = el;
    await old?.dismiss();
    if (isCurrent()) await el.present();
    else el.remove();
  }
  async function run(effects: EditorEffect[], updatedExisting?: boolean): Promise<void> {
    for (const e of effects) {
      if (!isCurrent()) return;
      let result: unknown = null;
      try {
        switch (e.op) {
          case 'toast':
            await show(e.message!);
            continue;
          case 'invalid': {
            setTimeout(() => {
              if (!isCurrent()) return;
              const el = frame.querySelector<HTMLElement>('[aria-invalid="true"]');
              if (el?.id === 'ingr-field-name' || el?.id === 'dish-field-name') el.focus();
              else el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
            continue;
          }
          case 'historyBack':
            if (host.back) await host.back();
            else await host.navigate('/tabs/management');
            continue;
          case 'navigate':
            if (!guard.consume(e.url!)) await host.navigate(e.url!);
            continue;
          case 'changed':
            if (e.change === 'save' && updatedExisting !== undefined)
              host.changed(config.tab, e.id!, e.change, updatedExisting);
            else host.changed(config.tab, e.id!, e.change!);
            continue;
          default:
            result = await config.effect(e);
            break;
        }
      } catch (error) {
        if (!isCurrent()) return;
        const code =
          error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
        if (
          /_session_(changed|revoked)$/.test(code) ||
          (error instanceof Error && /^(Catalog|Database) account changed\.$/u.test(error.message))
        ) {
          expire();
          return;
        }
        if (code.endsWith('_session_required')) {
          const identify =
            lease.identity ??
            (await import('../../../../core/signed-in/native-platform')).nativeSignedInPlatform
              .identity;
          const reply = await identify();
          if (!isCurrent()) return;
          if (
            'identity' in reply &&
            (!('generation' in reply) ||
              reply.identity.id !== lease.ownerId ||
              reply.generation !== lease.generation)
          ) {
            expire();
            return;
          }
        }
        if (!e.token) throw error;
        const next = JSON.parse(
          s.finish(
            e.token,
            false,
            JSON.stringify(
              error instanceof Error ? error.message : 'Có lỗi xảy ra, vui lòng thử lại',
            ),
          ),
        ) as EditorEffect[];
        render();
        await run(next);
        continue;
      }
      if (!isCurrent()) return;
      const next = JSON.parse(s.finish(e.token, true, JSON.stringify(result))) as EditorEffect[];
      render();
      await run(
        next,
        config.tab === 'ingredients' && e.op === 'save' ? typeof e.id === 'string' : undefined,
      );
    }
  }
  async function act(type: string, value = ''): Promise<void> {
    if (!isCurrent()) return;
    const effects = JSON.parse(s.action(type, value)) as EditorEffect[];
    if (guard.waiting) {
      guard.rendered(
        (JSON.parse(s.snapshot()) as { overlay: { kind: string } }).overlay.kind,
        effects,
      );
    }
    render();
    await run(effects);
  }
  function setAvailability(online: boolean, configured: boolean): void {
    if (!isCurrent()) return;
    s.action('online', String(online));
    s.action('availability', configured ? '' : 'Thêm khóa Groq trong Cài đặt, mục AI.');
    render();
  }
  render();
  return {
    enter: async () => {
      const configure = config
        .availability()
        .then((configured) => setAvailability(navigator.onLine, configured));
      await Promise.all([act('enter'), configure]);
    },
    availability: setAvailability,
    refresh: () => act('optionsChanged'),
    target: (n) => {
      if (isCurrent()) {
        s.action('target', String(n));
        render();
      }
    },
    back: () => act('back'),
    leave: (path) => act('leave', path),
    guard: (path) => {
      if (!isCurrent()) return Promise.resolve(false);
      const { overlay } = JSON.parse(s.snapshot()) as { overlay: { kind: string } };
      return guard.request(path, overlay.kind === 'discard', (url) => act('leave', url));
    },
    dispose: async () => {
      if (!alive) return;
      alive = false;
      guard.cancel();
      removeFrame();
      await flash?.dismiss();
      await sheet.dispose();
      for (const r of regions.reverse()) r.free();
      s.free();
    },
  };
}
