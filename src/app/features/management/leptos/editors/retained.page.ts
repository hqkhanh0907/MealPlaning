import { Location } from '@angular/common';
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
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { IonRouterOutlet, NavController } from '@ionic/angular/standalone';
import { AccountSession } from '../../../../core/account/account-session';
import { nativeAuthPort } from '../../../../core/account/native-auth-port';
import { GroqCredentials } from '../../../../core/services/ai/groq-credentials';
import { SeedLoader } from '../../../../core/services/seed/seed-loader';
import { NetworkStore } from '../../../../core/stores/network.store';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { managementEditorRoute } from './document-route';
import { ManagementEditorLayer } from './document-route-layer';
import { RetainedEditorChanges } from './retained-changes';

@Component({
  selector: 'app-retained-management-editor',
  templateUrl: './retained.page.html',
  styleUrl: './retained.page.scss',
  encapsulation: ViewEncapsulation.None,
})
export default class RetainedEditorPage {
  private readonly root: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly router = inject(Router);
  private readonly activated = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly nav = inject(NavController);
  private readonly outlet = inject(IonRouterOutlet, { optional: true });
  private readonly accounts = inject(AccountSession);
  private readonly network = inject(NetworkStore);
  private readonly profile = inject(ProfileStore);
  private readonly groq = inject(GroqCredentials);
  private readonly seeds = inject(SeedLoader);
  private readonly changes = inject(RetainedEditorChanges);
  private layer?: ManagementEditorLayer;
  private binding: string | null = null;
  private approved?: { target: string | null };
  private rendered = false;
  private visible = true;
  private url = '';

  constructor() {
    const destroy = inject(DestroyRef);
    let revision = this.seeds.dataRevision();
    afterNextRender(() => {
      this.rendered = true;
      this.enter();
    });
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (
        event instanceof NavigationEnd &&
        this.visible &&
        managementEditorRoute(event.urlAfterRedirects)
      )
        this.enter(event.urlAfterRedirects);
    });
    effect(() => {
      const binding = this.accounts.dataBinding(),
        target = this.profile.profile()?.target_calories ?? 0,
        online = this.network.online(),
        configured = this.groq.configured();
      untracked(() => {
        if (this.binding && this.binding !== binding) {
          this.expire();
          return;
        }
        this.layer?.target(target);
        this.layer?.availability(online, configured);
      });
    });
    effect(() => {
      const next = this.seeds.dataRevision();
      if (next === revision) return;
      revision = next;
      untracked(() => {
        if (this.visible && managementEditorRoute(this.url)?.kind === 'dish')
          void this.layer
            ?.refresh()
            .catch((error) =>
              console.warn('[Management] ingredient choices refresh failed.', error),
            );
      });
    });
    const back = (e: Event): void => {
      if (this.visible && this.layer?.activeUrl)
        (
          e as CustomEvent<{ register(priority: number, handler: () => void): void }>
        ).detail.register(99, () => {
          this.layer?.back();
        });
    };
    document.addEventListener('ionBackButton', back);
    destroy.onDestroy(() => {
      document.removeEventListener('ionBackButton', back);
      this.ionViewWillLeave();
    });
  }
  ionViewWillEnter(): void {
    this.visible = true;
    this.enter();
  }
  ionViewWillLeave(): void {
    this.visible = false;
    this.layer?.free();
    this.layer = undefined;
    this.binding = null;
    this.approved = undefined;
    this.url = '';
  }
  async guardEditorNavigation(next: string): Promise<boolean> {
    if (this.approved && (this.approved.target === null || this.approved.target === next))
      return true;
    if (this.binding && this.binding !== this.accounts.dataBinding()) return true;
    return this.layer?.guard(next) ?? true;
  }
  private expire(): void {
    this.root.hidden = true;
    const active = this.visible;
    this.ionViewWillLeave();
    if (active) location.replace('/');
  }
  private async navigateApproved(path: string): Promise<boolean> {
    const permit = { target: path };
    this.approved = permit;
    try {
      return await this.router.navigateByUrl(path);
    } finally {
      if (this.approved === permit) this.approved = undefined;
    }
  }
  private async backApproved(): Promise<boolean> {
    if (!this.outlet?.canGoBack()) return this.navigateApproved('/tabs/management');
    const permit = { target: null };
    this.approved = permit;
    try {
      this.nav.setDirection('back');
      return await this.outlet.pop();
    } finally {
      if (this.approved === permit) this.approved = undefined;
    }
  }
  private enter(path?: string): void {
    if (!this.visible || !this.rendered) return;
    const navigation = this.router.currentNavigation();
    const url =
      path ??
      (navigation
        ? this.router.serializeUrl(navigation.finalUrl ?? navigation.extractedUrl)
        : this.location.path(true));
    const route = managementEditorRoute(url);
    const snapshot = this.activated.snapshot;
    if (
      !route ||
      !snapshot.routeConfig?.path?.startsWith(route.kind + '/') ||
      snapshot.paramMap.get('id') !== route.id ||
      this.url === url
    )
      return;
    const ownerId = this.accounts.current()?.id,
      generation = this.accounts.nativeGeneration(),
      binding = this.accounts.dataBinding();
    if (!ownerId || !generation || !binding) {
      this.expire();
      return;
    }
    this.binding = binding;
    this.url = url;
    this.root.hidden = false;
    const current = (): boolean => this.accounts.dataBinding() === binding;
    const host = this.root.querySelector<HTMLElement>('[data-rust-retained=management-editor]')!;
    this.layer ??= new ManagementEditorLayer(
      {
        ownerId,
        generation,
        isCurrent: current,
        identity: () => nativeAuthPort.identity(),
        expire: () => this.expire(),
      },
      {
        navigateApproved: (path) => this.navigateApproved(path),
        backApproved: () => this.backApproved(),
        changed: (tab, id, op, updated) => this.changes.apply(binding, tab, id, op, updated),
      },
    );
    void this.layer
      .show(
        host,
        url,
        {
          target: this.profile.profile()?.target_calories ?? 0,
          online: this.network.online(),
          configured: this.groq.configured(),
        },
        () => this.visible && this.url === url && current(),
      )
      .catch(() => {
        if (this.visible && this.url === url && current()) {
          this.root.dataset['managementEditorFallback'] = 'initialization';
          void this.router.navigateByUrl(url, {
            replaceUrl: true,
            onSameUrlNavigation: 'reload',
            state: { managementEditorFallback: true },
          });
        }
      });
  }
}
