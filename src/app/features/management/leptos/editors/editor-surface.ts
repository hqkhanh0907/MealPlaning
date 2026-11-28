import { alertController, modalController } from '@ionic/core';

export interface View {
  update(json: string): void;
  free(): void;
}
export interface Action {
  type: string;
  value: string;
}
type Overlay = HTMLIonAlertElement | HTMLIonModalElement;
interface InFlight {
  kind: string;
  host: HTMLElement;
  view?: View;
  el?: Overlay;
  presented?: Promise<void>;
  released: boolean;
}
interface State {
  overlay: { kind: string; name?: string };
}
export class EditorSheets {
  private surface?: InFlight;
  private snapshot = '';
  private closing: Promise<void> = Promise.resolve();
  constructor(
    private readonly root: HTMLElement,
    private readonly current: () => boolean,
    private readonly dispatch: (action: Action) => void,
    private readonly mount: (
      root: HTMLElement,
      kind: string,
      json: string,
      action: (event: Action) => void,
    ) => View,
  ) {}

  update(raw: string): void {
    this.snapshot = raw;
    const { overlay } = JSON.parse(raw) as State;
    if (this.surface?.kind === overlay.kind) {
      this.surface.view?.update(raw);
      return;
    }
    const previous = this.surface;
    this.surface = undefined;
    if (previous) this.closing = this.release(previous);
    const closed = this.closing;
    if (overlay.kind === 'none' || !this.current()) return;
    const host = document.createElement('div');
    const next: InFlight = { kind: overlay.kind, host, released: false };
    this.surface = next;
    if (['delete', 'discard'].includes(overlay.kind)) {
      this.root.append(host);
      next.view = this.mount(host, overlay.kind, raw, this.dispatch);
      queueMicrotask(() => {
        const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
        if (this.surface === next && dialog) {
          dialog.tabIndex = -1;
          dialog.focus({ preventScroll: true });
        }
      });
      return;
    }
    next.presented = closed
      .then(async () => {
        if (this.surface !== next || !this.current()) return;
        let el: Overlay;
        if (overlay.kind === 'duplicate') {
          const choose = (type: string): void => {
            if (this.surface === next && this.current()) this.dispatch({ type, value: '' });
          };
          el = await alertController.create({
            header: 'Đã có nguyên liệu này',
            message:
              '"' +
              overlay.name +
              '" đã có trong danh sách. Bạn muốn cập nhật dữ liệu cũ với kết quả AI mới, hay tạo nguyên liệu mới?',
            buttons: [
              { text: 'Hủy', role: 'cancel' },
              { text: 'Tạo mới', handler: () => choose('duplicateCreate') },
              { text: 'Cập nhật cũ', handler: () => choose('duplicateUpdate') },
            ],
          });
        } else {
          host.classList.add('ion-page', 'management-editor-sheet');
          host.dataset['sheet'] = overlay.kind;
          next.view = this.mount(host, overlay.kind, this.snapshot, this.dispatch);
          const picker = ['category', 'ingredients', 'tag'].includes(overlay.kind);
          const stops =
            overlay.kind === 'usedBy'
              ? [0, 0.6, 0.9]
              : overlay.kind === 'preview'
                ? [0, 0.85, 1]
                : overlay.kind === 'grams'
                  ? [0, 0.6, 0.85]
                  : [0, 1];
          el = await modalController.create({
            component: host,
            cssClass: overlay.kind === 'recipeAi' ? 'management-editor-recipe-ai' : undefined,
            breakpoints: stops,
            initialBreakpoint: stops[1],
            handle: true,
            canDismiss: async () => {
              if (next.released || !this.current()) return true;
              const state = JSON.parse(this.snapshot) as { saving?: boolean; applying?: boolean };
              return !state.saving && !state.applying;
            },
            handleBehavior: picker ? 'cycle' : 'none',
          });
        }
        if (next.released || !this.current() || this.surface !== next) {
          el.remove();
          return;
        }
        next.el = el;
        void el.onDidDismiss().then(() => {
          if (this.surface === next && this.current())
            this.dispatch({ type: 'dismiss', value: '' });
        });
        await el.present();
      })
      .catch(() => {
        if (this.surface === next && this.current()) this.dispatch({ type: 'dismiss', value: '' });
      });
  }
  private async release(s: InFlight): Promise<void> {
    s.released = true;
    await s.presented;
    if (s.el) {
      await s.el.dismiss();
      s.el.remove();
    }
    s.view?.free();
    s.host.remove();
  }
  async dispose(): Promise<void> {
    const old = this.surface;
    this.surface = undefined;
    if (old) this.closing = this.release(old);
    await this.closing;
  }
}
