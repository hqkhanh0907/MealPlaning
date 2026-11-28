import {
  afterNextRender,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  untracked,
  ViewEncapsulation,
} from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AccountSession } from '../../../core/account/account-session';
import { ReminderCoordinator } from '../../../core/services/notifications/reminder-coordinator';
import { LocalDay } from '../../../core/stores/local-day';
import { ProfileStore } from '../../../core/stores/profile.store';
import { retainedDashboard, type ResidentDashboard } from '../../dashboard/leptos/resident';
import { WorkoutNavigation } from '../workout-navigation';
import type { FitnessPanel } from './standalone/panel';
import type { FitnessRoute } from './standalone/types';
import { documentWorkoutRoute } from './document-route';

@Component({
  selector: 'app-retained-fitness',
  templateUrl: './retained-fitness.page.html',
  styleUrl: './retained-fitness.page.scss',
  encapsulation: ViewEncapsulation.None,
})
export default class RetainedFitnessPage {
  private readonly host: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly accounts = inject(AccountSession);
  private readonly router = inject(Router);
  private readonly nav = inject(WorkoutNavigation);
  private readonly reminders = inject(ReminderCoordinator);
  private readonly profiles = inject(ProfileStore);
  private readonly localDay = inject(LocalDay);
  private readonly route: FitnessRoute =
    inject(ActivatedRoute).snapshot.routeConfig?.path === 'session'
      ? '/training/session'
      : '/training/today';
  private owner: ResidentDashboard | null = null;
  private panel: FitnessPanel | null = null;
  private surface?: HTMLElement;
  private rendered = false;
  private visible = true;
  private ticket = 0;

  constructor() {
    const destroy = inject(DestroyRef);
    const parentEnter = (): void => {
      if (documentWorkoutRoute(this.router.url) === this.route) this.ionViewWillEnter();
    };
    const parentLeave = (): void => this.ionViewWillLeave();
    afterNextRender(() => {
      this.rendered = true;
      const tabs = this.host.closest('app-workout-tabs');
      // Ionic re-enters the parent outlet when Session returns to its cached Today child.
      tabs?.addEventListener('ionViewDidEnter', parentEnter);
      tabs?.addEventListener('ionViewWillLeave', parentLeave);
      destroy.onDestroy(() => {
        tabs?.removeEventListener('ionViewDidEnter', parentEnter);
        tabs?.removeEventListener('ionViewWillLeave', parentLeave);
      });
      this.attach();
    });
    this.router.events.pipe(takeUntilDestroyed(destroy)).subscribe((event) => {
      if (
        event instanceof NavigationEnd &&
        this.visible &&
        documentWorkoutRoute(event.urlAfterRedirects) !== this.route
      )
        this.ionViewWillLeave();
    });
    effect(() => {
      const binding = this.accounts.dataBinding(),
        profile = this.profiles.profile();
      untracked(() => {
        if (this.owner && this.owner.binding !== binding) {
          this.host.hidden = true;
          this.owner.dispose();
          if (this.visible) location.replace('/');
        } else if (this.visible && profile) this.panel?.profile(profile);
      });
    });
    effect(() => {
      const iso = this.localDay.iso();
      untracked(() => {
        if (this.visible) this.panel?.day(iso);
      });
    });
    const back = (e: Event): void => {
      if (this.visible && this.panel?.overlay()) {
        (
          e as CustomEvent<{ register(priority: number, handler: () => void): void }>
        ).detail.register(99, () => {
          this.panel?.back();
        });
      }
    };
    document.addEventListener('ionBackButton', back);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('ionBackButton', back);
      this.ionViewWillLeave();
    });
  }
  ionViewWillEnter(): void {
    this.visible = true;
    this.attach();
  }
  ionViewWillLeave(): void {
    this.visible = false;
    this.ticket++;
    if (this.surface) this.owner?.leave(this.surface);
    this.owner = null;
    this.panel = null;
    this.surface = undefined;
  }
  private attach(): void {
    if (!this.rendered || !this.visible || this.surface) return;
    const owner = retainedDashboard(this.accounts.dataBinding());
    if (!owner?.mountFitness) {
      this.host.hidden = true;
      location.replace(this.route);
      return;
    }
    this.host.hidden = false;
    const surface = this.host.querySelector<HTMLElement>('[data-rust-retained=fitness]')!;
    const ticket = ++this.ticket;
    this.surface = surface;
    this.owner = owner;
    const active = (): boolean => this.visible && this.ticket === ticket && surface.isConnected;
    const go = (path: string): Promise<boolean> => {
      if (path === 'back') return this.nav.back();
      if (path === '/training/today') return this.nav.today();
      if (path === '/training/session') return this.nav.session();
      return this.router.navigateByUrl(path);
    };
    void owner
      .mountFitness(surface, this.route, go, active, () => this.reminders.refresh())
      .then((panel) => {
        if (active()) this.panel = panel;
      });
  }
}
