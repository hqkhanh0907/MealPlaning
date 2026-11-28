import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  untracked,
  ViewEncapsulation,
} from '@angular/core';
import { Router } from '@angular/router';
import { AccountSession } from '../../../core/account/account-session';
import { CameraCapture } from '../../../core/services/camera/camera-capture';
import { NetworkStore } from '../../../core/stores/network.store';
import { LocalDay } from '../../../core/stores/local-day';
import { ProfileStore } from '../../../core/stores/profile.store';
import { CalendarStore } from '../../../core/stores/calendar.store';
import { retainedDashboard } from './resident';

@Component({
  selector: 'app-leptos-dashboard',
  templateUrl: './retained.page.html',
  styleUrl: '../leptos-dashboard.page.scss',
  encapsulation: ViewEncapsulation.None,
})
export default class RetainedDashboardPage {
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly account = inject(AccountSession);
  private readonly router = inject(Router);
  private readonly network = inject(NetworkStore);
  private readonly day = inject(LocalDay);
  private readonly photos = inject(CameraCapture);
  private readonly profiles = inject(ProfileStore);
  private readonly calendar = inject(CalendarStore);
  private rendered = false;
  private entered = true;
  private sequence = 0;
  private lease: ReturnType<typeof retainedDashboard> = null;
  constructor() {
    afterNextRender(() => {
      this.rendered = true;
      this.attach();
    });
    effect(() => {
      const online = this.network.online();
      untracked(() => this.lease?.session.online(online));
    });
    effect(() => {
      const iso = this.day.iso();
      untracked(() => {
        if (this.entered) void this.lease?.session.day(iso).catch(() => undefined);
      });
    });
    effect(() => {
      const profile = this.profiles.profile();
      const binding = this.account.dataBinding();
      untracked(() => {
        if (this.lease && binding !== this.lease.binding) {
          this.root.hidden = true;
          this.lease.dispose();
          this.lease = null;
          if (this.entered) location.replace('/');
          return;
        }
        if (this.lease && binding === this.lease.binding && profile)
          this.lease.session.profile(JSON.stringify(profile));
      });
    });
    effect(() => {
      this.photos.restoreVersion();
      untracked(() => {
        if (this.entered) void this.lease?.session.restored().catch(() => undefined);
      });
    });
    effect(() => {
      this.calendar.invalidationTick();
      untracked(() => {
        if (this.entered) void this.lease?.session.visible().catch(() => undefined);
      });
    });
    inject(DestroyRef).onDestroy(() => this.ionViewWillLeave());
  }
  ionViewWillEnter(): void {
    this.entered = true;
    this.attach();
  }
  ionViewWillLeave(): void {
    this.entered = false;
    this.sequence++;
    this.lease?.leave(this.root);
  }
  private attach(): void {
    if (!this.rendered || !this.entered) return;
    this.lease = retainedDashboard(this.account.dataBinding());
    if (!this.lease) {
      location.replace('/');
      return;
    }
    const seq = ++this.sequence;
    this.lease.session.online(this.network.online());
    this.root.dataset['rustRetained'] = 'dashboard';
    void this.lease
      .mount(
        this.root,
        async (path, state) =>
          (await this.router.navigateByUrl(path, { state })) &&
          this.router.url.split(/[?#]/, 1)[0] === path,
        () => this.entered && seq === this.sequence,
      )
      .catch(() => {
        if (this.entered && seq === this.sequence) location.replace('/');
      });
  }
}
