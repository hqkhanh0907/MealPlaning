import { inject, Injectable, Injector, NgZone } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { AccountSession } from '../account/account-session';
import { AccountSync } from '../account/account-sync';
import { loadedLeptosModule } from '../leptos-module';
import { cleanupOldAiLogs } from '../services/ai/ai-log';
import { Database } from '../services/database/database';
import { ReminderCoordinator } from '../services/notifications/reminder-coordinator';
import { LocalDay } from '../stores/local-day';
import { NetworkStore } from '../stores/network.store';
import { ProfileStore } from '../stores/profile.store';
import {
  acquireSignedInDocument,
  type SignedInDocument,
  type SignedInHost,
  type SignedInPolicy,
} from './document-runtime';

@Injectable({ providedIn: 'root' })
export class AngularSignedInRuntime {
  private readonly injector = inject(Injector);
  private readonly account = inject(AccountSession);
  private binding: string | null = null;
  private document: SignedInDocument | null = null;
  private seedWork?: () => void;

  readonly host: SignedInHost = {
    binding: () => this.account.dataBinding(),
    reminders: () =>
      void this.injector
        .get(ReminderCoordinator)
        .refresh()
        .catch((err) => console.warn('[App] notification sync failed:', err)),
    day: (now, date) => {
      this.injector.get(LocalDay).iso.set(date);
      void this.injector
        .get(ProfileStore)
        .refreshTargets(now)
        .catch((err) => console.warn('[App] profile targets refresh failed:', err));
    },
    status: () => void this.injector.get(AccountSync).refreshStatus(),
    splash: () => void SplashScreen.hide(),
    statusBar: () => {
      const color = getComputedStyle(document.documentElement)
        .getPropertyValue('--ion-toolbar-background')
        .trim();
      void StatusBar.setBackgroundColor({ color });
      void StatusBar.setStyle({ style: Style.Light });
    },
    network: this.injector.get(NetworkStore),
    seed: () => this.seedWork?.(),
    cleanAi: () =>
      void cleanupOldAiLogs(this.injector.get(Database), 30).catch((err) =>
        console.warn('[App] cleanupOldAiLogs failed:', err),
      ),
  };

  private acquire(): SignedInDocument | null {
    if (Capacitor.getPlatform() !== 'android') return null;
    const module = loadedLeptosModule();
    if (
      !module ||
      !('createSignedInRuntime' in module) ||
      typeof module.createSignedInRuntime !== 'function'
    )
      return null;
    const binding = this.account.dataBinding();
    if (this.binding !== binding) this.dispose();
    if (!binding) return null;
    if (this.document) return this.document;
    const create = module.createSignedInRuntime as () => SignedInPolicy;
    this.binding = binding;
    this.document = acquireSignedInDocument(document, binding, this.host, create);
    return this.document;
  }

  prepare(): boolean {
    return this.acquire() !== null;
  }

  databaseReady(seed: () => void): boolean {
    const lease = this.acquire();
    if (!lease) return false;
    this.seedWork = seed;
    this.injector.get(NgZone).runOutsideAngular(() => lease.databaseReady());
    return true;
  }

  start(): boolean {
    const lease = this.acquire();
    if (!lease) return false;
    this.injector.get(NgZone).runOutsideAngular(() => lease.start());
    return true;
  }

  dispose(): void {
    this.document?.dispose();
    this.document = null;
    this.seedWork = undefined;
    this.binding = null;
  }
}
