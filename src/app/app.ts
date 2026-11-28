import { Component, DestroyRef, NgZone, afterNextRender, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular/standalone';
import { Capacitor } from '@capacitor/core';

import { Theme } from './core/services/theme/theme-service';
import { localIsoDate } from './core/utils/local-date';
import { AccountSession } from './core/account/account-session';
import { AngularSignedInRuntime } from './core/signed-in/angular-runtime';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
  imports: [IonApp, IonRouterOutlet],
})
export class App {
  private readonly account = inject(AccountSession);
  private readonly themeService = inject(Theme);
  private readonly zone = inject(NgZone);
  private readonly runtime = inject(AngularSignedInRuntime);
  private dateTimer?: number;
  private syncTimer?: number;

  constructor() {
    const signedIn = this.runtime.prepare();
    let fallbackNetworkStarted = false;
    const visible = (): void => this.onVisibilityChange();
    const listen = (): void => {
      document.addEventListener('visibilitychange', visible);
      window.addEventListener('pageshow', visible);
    };
    if (!signedIn) listen();
    inject(DestroyRef).onDestroy(() => {
      this.runtime.dispose();
      if (fallbackNetworkStarted) void this.runtime.host.network.stop();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pageshow', visible);
      window.clearTimeout(this.dateTimer);
      window.clearInterval(this.syncTimer);
    });
    // Profile is loaded by APP_INITIALIZER (xem database.provider.ts) before
    // the App component is instantiated, so the signal is already populated
    // (or null if onboarding hasn't been completed).
    // Light-only since Story 2.6 (2026-05-08). Theme service is a no-op shim.
    this.themeService.apply('light');

    afterNextRender(() => {
      if (signedIn && this.runtime.start()) return;
      if (signedIn) listen();
      this.onVisibilityChange();
      this.runtime.host.splash();
      if (this.account.required && !this.account.current()) return;
      if (Capacitor.isNativePlatform()) this.runtime.host.statusBar();
      fallbackNetworkStarted = true;
      void this.runtime.host.network.start();
      if (this.account.required) {
        this.zone.runOutsideAngular(() => {
          this.syncTimer = window.setInterval(() => {
            if (!document.hidden) this.runtime.host.status();
          }, 5_000);
        });
      }
      this.runtime.host.cleanAi();
    });
  }

  protected onVisibilityChange(): void {
    window.clearTimeout(this.dateTimer);
    if (document.hidden) return;
    if (Capacitor.isNativePlatform()) this.runtime.host.reminders();
    if (this.account.required && !this.account.current()) return;
    this.watchLocalDay();
    if (this.account.required) this.runtime.host.status();
  }

  private watchLocalDay(previousDay?: string, quickChecks = 5): void {
    if (document.hidden) return;
    const now = new Date();
    const today = localIsoDate(now);
    if (today !== previousDay) this.runtime.host.day(now, today);
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    // Android can publish a new time zone after the WebView becomes visible.
    const delay = Math.min(midnight.getTime() - now.getTime(), quickChecks > 0 ? 1000 : 60_000);
    this.zone.runOutsideAngular(() => {
      this.dateTimer = window.setTimeout(
        () => this.watchLocalDay(today, Math.max(0, quickChecks - 1)),
        delay,
      );
    });
  }
}
