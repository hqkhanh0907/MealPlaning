import {
  alertController,
  modalController,
  toastController,
  createGesture,
  type Gesture,
} from '@ionic/core';
import { defineCustomElement as alertElement } from '@ionic/core/components/ion-alert';
import { defineCustomElement as modalElement } from '@ionic/core/components/ion-modal';
import { defineCustomElement as datetime } from '@ionic/core/components/ion-datetime';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  alertCircleOutline,
  calendarClearOutline,
  calendarOutline,
  chevronBack,
  chevronDown,
  chevronForward,
  checkmarkCircleOutline,
  closeCircleOutline,
  close,
  closeOutline,
  copyOutline,
  createOutline,
  ellipseOutline,
  ellipsisHorizontal,
  informationCircleOutline,
  lockClosedOutline,
  radioButtonOnOutline,
  removeCircleOutline,
  searchOutline,
  settingsOutline,
  sparklesOutline,
  swapHorizontalOutline,
  trashOutline,
} from 'ionicons/icons';
import { dashboardElements } from '../../../dashboard/leptos/standalone-host';
import type { CalendarSession } from './types';

export function defineCalendarElements(): void {
  dashboardElements();
  [alertElement, modalElement, datetime].forEach((define) => define());
  addIcons({
    addCircleOutline,
    alertCircleOutline,
    calendarClearOutline,
    calendarOutline,
    chevronBack,
    chevronDown,
    chevronForward,
    checkmarkCircleOutline,
    closeCircleOutline,
    close,
    closeOutline,
    copyOutline,
    createOutline,
    ellipseOutline,
    ellipsisHorizontal,
    informationCircleOutline,
    lockClosedOutline,
    radioButtonOnOutline,
    removeCircleOutline,
    searchOutline,
    settingsOutline,
    sparklesOutline,
    swapHorizontalOutline,
    trashOutline,
  });
}
interface Picker {
  id: number;
  ready: Promise<HTMLIonModalElement | null>;
  closing?: Promise<boolean>;
}

export class CalendarSurface {
  private modal?: Picker;
  private alert?: Promise<HTMLIonAlertElement | null>;
  private disposed = false;
  private toast?: HTMLIonToastElement;
  private gesture?: Gesture;
  private timers = new Map<number, number>();
  private frame?: number;
  constructor(private readonly current: () => CalendarSession | null) {}
  attach(host: HTMLElement): void {
    this.gesture?.destroy();
    const el = host.querySelector<HTMLElement>('app-leptos-calendar-body')!;
    this.gesture = createGesture({
      el,
      gestureName: 'calendar-day-swipe',
      threshold: 30,
      canStart: () => !!el.querySelector('.calendar-swipe-area') && !this.current()?.overlayKind(),
      onEnd: ({ deltaX }) => {
        if (Math.abs(deltaX) >= 60)
          void this.current()?.action({ type: 'swipe', delta: deltaX < 0 ? 1 : -1 });
      },
    });
    this.gesture.enable(true);
  }
  focus(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.current()?.focus();
    });
  }
  setUndo({ id, ms }: { id: number; ms: number }): void {
    this.clearUndo(id);
    this.timers.set(
      id,
      window.setTimeout(() => {
        this.timers.delete(id);
        this.current()?.expireUndo(id);
      }, ms),
    );
  }
  clearUndo(id: number): void {
    window.clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }
  async showToast(message: string): Promise<void> {
    const session = this.current();
    if (!session || this.disposed) return;
    const el = await toastController.create({
      message,
      duration: 2000,
      position: 'bottom',
      positionAnchor:
        document.querySelector<HTMLElement>('app-calendar .undo-toast') ??
        document.querySelector('ion-tab-bar') ??
        undefined,
    });
    if (this.disposed || this.current() !== session) {
      el.remove();
      return;
    }
    const old = this.toast;
    this.toast = el;
    await old?.dismiss();
    await el.present();
  }
  async openPicker({ id }: { id: number }): Promise<HTMLElement> {
    const session = this.current();
    if (!session || this.disposed) throw Error('Calendar session closed.');
    const previous = this.modal;
    const host = document.createElement('div');
    host.className = 'ion-page';
    const picker: Picker = {
      id,
      ready: Promise.resolve().then(async () => {
        if (previous && !(await this.dismissPicker(previous))) {
          if (this.modal === picker) this.modal = previous;
          throw Error('Calendar picker is still open.');
        }
        const el = await modalController.create({
          component: host,
          cssClass: ['leptos-logging-modal', 'standalone-calendar-logging'],
          breakpoints: [0, 1],
          initialBreakpoint: 1,
          handle: true,
          handleBehavior: 'cycle',
        });
        if (
          this.modal !== picker ||
          picker.closing ||
          this.current() !== session ||
          this.disposed
        ) {
          el.remove();
          return null;
        }
        void el.onDidDismiss().then(() => {
          if (this.modal !== picker) return;
          this.modal = undefined;
          if (this.current() === session && !this.disposed)
            void session.action({ type: 'dismissedPicker', id });
        });
        await el.present();
        return el;
      }),
    };
    this.modal = picker;
    try {
      await picker.ready;
    } catch (error) {
      if (this.modal === picker) this.modal = undefined;
      throw error;
    }
    return host;
  }
  closePicker(id: number): Promise<boolean> {
    return this.modal?.id === id ? this.dismissPicker(this.modal) : Promise.resolve(false);
  }
  private dismissPicker(picker: Picker): Promise<boolean> {
    picker.closing ??= picker.ready.then(async (el) => {
      if (!el) {
        if (this.modal === picker) this.modal = undefined;
        return true;
      }
      const closed = await el.dismiss();
      if (!closed) picker.closing = undefined;
      return closed;
    });
    return picker.closing;
  }
  async showServings(row: { servings: number }): Promise<void> {
    const session = this.current();
    if (!session || this.disposed) return;
    this.closeServings();
    const presented: Promise<HTMLIonAlertElement | null> = alertController
      .create({
        header: 'Sửa khẩu phần',
        message: 'Nhập số phần từ 0,1 đến 20.',
        inputs: [
          {
            name: 'servings',
            type: 'number',
            value: row.servings,
            min: 0.1,
            max: 20,
            attributes: { inputmode: 'decimal', step: 'any', 'aria-label': 'Khẩu phần' },
          },
        ],
        buttons: [
          { text: 'Hủy', role: 'cancel' },
          {
            text: 'Lưu khẩu phần',
            handler: async (inputs: { servings: string }) => {
              if (this.current() !== session || this.alert !== presented) return true;
              await session.action({ type: 'servingsInput', value: Number(inputs.servings) });
              return this.current() !== session || session.overlayKind() !== 'servings';
            },
          },
        ],
      })
      .then(async (el) => {
        if (this.alert !== presented || this.current() !== session || this.disposed) {
          el.remove();
          return null;
        }
        void el.onDidDismiss().then(() => {
          if (this.alert !== presented) return;
          this.alert = undefined;
          if (this.current() === session && !this.disposed)
            void session.action({ type: 'dismissedServings' });
        });
        await el.present();
        return el;
      });
    this.alert = presented;
    await presented;
  }
  closeServings(): void {
    const presented = this.alert;
    this.alert = undefined;
    void presented?.then((el) => el?.dismiss());
  }
  detach(): void {
    this.gesture?.destroy();
    this.gesture = undefined;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }
  dispose(): void {
    this.disposed = true;
    this.detach();
    for (const id of this.timers.keys()) this.clearUndo(id);
    if (this.modal) void this.closePicker(this.modal.id);
    this.closeServings();
    void this.toast?.dismiss();
  }
}
