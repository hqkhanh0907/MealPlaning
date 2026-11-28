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
import { AccountSession } from '../../../../core/account/account-session';
import { takeCalendarEntry } from '../../../../core/account/calendar-navigation';
import { NetworkStore } from '../../../../core/stores/network.store';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { LocalDay } from '../../../../core/stores/local-day';
import { DishStore } from '../../../../core/stores/dish.store';
import { IngredientStore } from '../../../../core/stores/ingredient.store';
import { retainedDashboard } from '../../../dashboard/leptos/resident';
import type { CalendarPanel } from './panel';
@Component({
  selector: 'app-leptos-calendar',
  templateUrl: './retained.page.html',
  styleUrl: '../calendar.page.scss',
  encapsulation: ViewEncapsulation.None,
})
export default class RetainedCalendarPage {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly accounts = inject(AccountSession);
  private readonly router = inject(Router);
  private readonly network = inject(NetworkStore);
  private readonly day = inject(LocalDay);
  private readonly profiles = inject(ProfileStore);
  private readonly dishes = inject(DishStore);
  private readonly ingredients = inject(IngredientStore);
  private owner: ReturnType<typeof retainedDashboard> = null;
  private panel: CalendarPanel | null = null;
  private visible = true;
  private rendered = false;
  private ticket = 0;
  private mounting = false;
  constructor() {
    afterNextRender(() => {
      this.rendered = true;
      this.attach();
    });
    effect(() => {
      const binding = this.accounts.dataBinding();
      const p = this.profiles.profile();
      untracked(() => {
        if (this.owner && this.owner.binding !== binding) {
          this.el.hidden = true;
          this.owner.dispose();
          this.owner = null;
          if (this.visible) location.replace('/');
          return;
        }
        if (p && this.visible) this.panel?.profile(p);
      });
    });
    effect(() => {
      const day = this.day.iso();
      untracked(() => {
        void this.panel?.day(day).catch(() => undefined);
      });
    });
    effect(() => {
      const online = this.network.online();
      untracked(() => this.panel?.online(online));
    });
    effect(() => {
      this.dishes.dishChanged();
      this.ingredients.nutritionRevision();
      untracked(() => {
        if (this.visible) this.panel?.refresh();
      });
    });
    const back = (event: Event): void => {
      if (this.visible && this.panel?.overlay())
        (
          event as CustomEvent<{ register(priority: number, handler: () => void): void }>
        ).detail.register(99, () => {
          this.panel?.back();
        });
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
    this.mounting = false;
    this.ticket++;
    this.owner?.leave(this.el);
    this.panel = null;
  }
  private attach(): void {
    if (!this.visible || !this.rendered || this.mounting) return;
    this.mounting = true;
    const binding = this.accounts.dataBinding();
    this.owner = retainedDashboard(binding);
    if (!this.owner?.mountCalendar) {
      location.replace('/tabs/calendar');
      return;
    }
    const seq = ++this.ticket;
    this.el.dataset['rustRetained'] = 'calendar';
    const entry = takeCalendarEntry(binding, history.state) ?? null;
    void this.owner
      .mountCalendar(
        this.el,
        async (path, state) =>
          (await this.router.navigateByUrl(path, { state })) &&
          this.router.url.split(/[?#]/, 1)[0] === path,
        () => this.visible && seq === this.ticket,
        entry,
        () => ({
          day: this.day.iso(),
          profile: this.profiles.profile(),
          online: this.network.online(),
        }),
      )
      .then((panel) => {
        if (!panel || !this.visible || seq !== this.ticket) return;
        this.panel = panel;
        panel.online(this.network.online());
      })
      .catch(() => {
        if (this.visible && seq === this.ticket) location.replace('/tabs/calendar');
      });
  }
}
