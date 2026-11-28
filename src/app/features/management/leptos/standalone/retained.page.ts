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
import { Router } from '@angular/router';
import { AccountSession } from '../../../../core/account/account-session';
import { DishStore } from '../../../../core/stores/dish.store';
import { IngredientStore } from '../../../../core/stores/ingredient.store';
import { retainedManagement } from './resident';
import type { ManagementPanel } from './panel';
@Component({
  selector: 'app-retained-management',
  templateUrl: './retained.page.html',
  styleUrl: './management.scss',
  encapsulation: ViewEncapsulation.None,
})
export default class RetainedManagementPage {
  private readonly host = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly account = inject(AccountSession);
  private readonly router = inject(Router);
  private readonly dishes = inject(DishStore);
  private readonly ingredients = inject(IngredientStore);
  private panel: ManagementPanel | null = null;
  private leave?: () => void;
  private rendered = false;
  private visible = true;
  constructor() {
    afterNextRender(() => {
      this.rendered = true;
      this.attach();
    });
    effect(() => {
      const binding = this.account.dataBinding();
      untracked(() => {
        if (this.panel && retainedManagement(binding) !== this.panel) {
          this.host.hidden = true;
          if (this.visible) location.replace('/');
        }
      });
    });
    const back = (e: Event): void => {
      if (this.visible && this.panel?.hasOverlay())
        (
          e as CustomEvent<{ register: (priority: number, callback: () => void) => void }>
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
    this.leave?.();
    this.leave = undefined;
    this.panel?.detach();
    this.panel = null;
  }
  private attach(): void {
    if (!this.rendered || !this.visible || this.panel) return;
    const p = retainedManagement(this.account.dataBinding());
    if (!p) {
      this.host.hidden = true;
      location.replace('/tabs/management');
      return;
    }
    this.host.hidden = false;
    this.panel = p;
    this.leave = p.connect(
      (path) => this.router.navigateByUrl(path),
      (tab, id) => {
        if (tab === 'dishes') {
          this.dishes.dishes.update((rows) => rows.filter((row) => row.id !== id));
          this.dishes.dishChanged.update((n) => n + 1);
        } else this.ingredients.ingredients.update((rows) => rows.filter((row) => row.id !== id));
      },
    );
    p.attach(this.host.querySelector('.management-retained-surface')!);
    void p.enter().catch(() => undefined);
  }
}
