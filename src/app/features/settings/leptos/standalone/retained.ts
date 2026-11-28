import { Location } from '@angular/common';
import {
  afterNextRender,
  Component,
  type ComponentRef,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  untracked,
  ViewContainerRef,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { IonRouterOutlet, NavController } from '@ionic/angular/standalone';
import { loadSettingsPage, type SettingsKind } from '../settings-renderer';
import { mountSettingsEditorPanel } from './editor-panel';
import { mountSettingsHomePanel } from './home-panel';
import type { SettingsHomePanel, SettingsHomeState } from './home';
import type { RetainedActor } from './retained-ports';
import { RetainedSettingsPorts } from './retained-ports';

interface OriginalView {
  ionViewWillEnter?(): void | Promise<void>;
  ionViewWillLeave?(): void;
}

@Component({
  selector: 'app-retained-settings',
  templateUrl: './retained.html',
  styleUrl: './retained.scss',
  providers: [RetainedSettingsPorts],
})
export default class RetainedSettingsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly outlet = inject(IonRouterOutlet, { optional: true });
  private readonly nav = inject(NavController);
  private readonly location = inject(Location);
  private readonly root: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private readonly sources = inject(RetainedSettingsPorts);
  private readonly originalHost = viewChild.required('originalHost', { read: ViewContainerRef });
  private readonly kind: SettingsKind = this.route.snapshot.data['settingsKind'];
  private actor: RetainedActor | null = null;
  private home?: SettingsHomePanel;
  private displayedConflict: SettingsHomeState['sync']['workoutConflict'] = null;
  private editor?: Awaited<ReturnType<typeof mountSettingsEditorPanel>>;
  private editorVersion = 0;
  private refreshEditorOnReturn = false;
  private visible = true;
  private rendered = false;
  private visit = 0;
  private mounting = -1;
  private ready = -1;
  private original?: ComponentRef<OriginalView>;

  constructor() {
    effect(() => {
      const state = this.sources.state();
      untracked(() => this.publish(state));
    });
    afterNextRender(() => {
      this.rendered = true;
      this.publish(this.sources.state());
    });
    this.destroy.onDestroy(() => {
      this.visible = false;
      this.visit++;
      this.reset();
    });
  }
  ionViewWillEnter(): void {
    if (!this.visible && this.refreshEditorOnReturn) this.dropEditor();
    this.visible = true;
    if (this.rendered) this.publish(this.sources.state());
  }
  ionViewWillLeave(): void {
    if (!this.visible) return;
    this.visible = false;
    this.visit++;
    this.home?.suspend();
    this.original?.instance.ionViewWillLeave?.();
  }
  private dropEditor(): void {
    this.editorVersion++;
    this.refreshEditorOnReturn = false;
    this.editor?.dispose();
    this.editor = undefined;
  }
  private reset(): void {
    this.home?.dispose();
    this.home = undefined;
    this.displayedConflict = null;
    this.dropEditor();
    this.ready = -1;
    this.original?.destroy();
    this.original = undefined;
    this.mounting = -1;
    this.actor = null;
  }
  private publish(state: SettingsHomeState | null): void {
    if (this.destroy.destroyed) return;
    if (
      this.actor &&
      (!state ||
        this.actor.ownerId !== state.account.id ||
        this.actor.generation !== state.generation)
    ) {
      this.visit++;
      this.reset();
      this.root.hidden = true;
      if (!state && this.visible && !this.sources.signingOut) {
        if (this.sources.hasAccount()) {
          void this.router.navigateByUrl(this.router.url, {
            replaceUrl: true,
            onSameUrlNavigation: 'reload',
          });
        } else {
          const visit = this.visit;
          void this.sources
            .signedOut()
            .then((empty) => {
              if (
                empty &&
                this.visit === visit &&
                this.visible &&
                !this.destroy.destroyed &&
                !this.sources.hasAccount()
              )
                void this.router.navigateByUrl('/account', { replaceUrl: true });
            })
            .catch(() => undefined);
        }
      }
    }
    if (!state || !this.rendered) return;
    this.actor ??= { ownerId: state.account.id, generation: state.generation };
    this.root.hidden = false;
    if (this.home) {
      this.displayedConflict = state.sync.workoutConflict;
      this.home.update(state);
    }
    this.editor?.update({ today: state.today, profile: state.profile, name: state.account.name });
    if (!this.visible || this.mounting === this.visit || this.ready === this.visit) return;
    const visit = this.visit;
    this.mounting = visit;
    const actor = this.actor;
    void this.show(actor, state, visit)
      .catch(async () => {
        if (!this.active(visit, actor)) return;
        const page = await loadSettingsPage(this.kind);
        if (!this.active(visit, actor)) return;
        this.original = this.originalHost().createComponent(page) as ComponentRef<OriginalView>;
        this.original.location.nativeElement.classList.add('ion-page');
        this.original.changeDetectorRef.detectChanges();
        this.ready = visit;
        await this.original.instance.ionViewWillEnter?.();
      })
      .finally(() => {
        if (this.mounting === visit) this.mounting = -1;
      });
  }
  private active(visit: number, actor: RetainedActor): boolean {
    if (
      this.destroy.destroyed ||
      !this.visible ||
      this.visit !== visit ||
      !this.sources.matches(actor)
    )
      return false;
    const path = this.kind === 'home' ? '/settings' : '/settings/' + this.kind;
    const incoming = this.router.currentNavigation();
    const active = (incoming ? this.router.serializeUrl(incoming.extractedUrl) : this.router.url)
      .split(/[?#]/u, 1)[0]
      .replace(/\/$/u, '');
    return active === path;
  }
  private back(): void {
    if (this.outlet?.canGoBack()) {
      this.nav.setDirection('back');
      void this.outlet.pop();
      return;
    }
    if (!this.outlet && this.router.lastSuccessfulNavigation()?.previousNavigation) {
      this.location.back();
      return;
    }
    void this.nav.navigateBack(this.kind === 'home' ? '/' : '/settings');
  }
  private async show(actor: RetainedActor, state: SettingsHomeState, visit: number): Promise<void> {
    const target = this.root.querySelector<HTMLElement>('.retained-settings-surface')!;
    const bound = (): boolean => !this.destroy.destroyed && this.sources.matches(actor);
    const active = (): boolean => this.active(visit, actor);
    if (!active()) return;
    if (this.original) {
      this.ready = visit;
      await Promise.resolve(this.original.instance.ionViewWillEnter?.()).catch(() => undefined);
      return;
    }
    if (this.kind === 'home') {
      if (!this.home) {
        const ownerVisible = (): boolean =>
          this.visible &&
          this.actor?.ownerId === actor.ownerId &&
          this.actor.generation === actor.generation &&
          this.active(this.visit, actor);
        const port = this.sources.home(
          { ...actor, isCurrent: bound },
          {
            back: () => {
              if (ownerVisible()) this.back();
            },
            navigate: (path) => {
              if (ownerVisible()) return this.router.navigateByUrl(path);
              return;
            },
          },
          () => this.displayedConflict,
        );
        const pending = await mountSettingsHomePanel(target, state, port);
        if (!active()) {
          pending.dispose();
          return;
        }
        this.home = pending;
      }
      const current = this.sources.state();
      if (current) {
        this.displayedConflict = current.sync.workoutConflict;
        this.home.update(current);
      }
      this.ready = visit;
      await this.home.enter().catch(() => undefined);
      return;
    }
    if (this.editor) {
      this.ready = visit;
      return;
    }
    const version = ++this.editorVersion;
    const onPage = (): boolean => version === this.editorVersion && this.active(this.visit, actor);
    const data = this.sources.data(actor);
    let submittedAt: number | undefined;
    const write = async <T>(operation: () => Promise<T>): Promise<T> => {
      const started = this.visit;
      try {
        const value = await operation();
        if (this.editorVersion === version && this.sources.matches(actor)) {
          this.refreshEditorOnReturn = true;
          if (this.visible && started !== this.visit) {
            this.dropEditor();
            this.ready = -1;
            this.publish(this.sources.state());
          }
        }
        return value;
      } catch (error) {
        submittedAt = undefined;
        throw error;
      }
    };
    const next = await mountSettingsEditorPanel(
      target,
      this.kind,
      { profile: state.profile, today: state.today, name: state.account.name },
      { ...actor, isCurrent: onPage },
      {
        ...data,
        identity: async () => {
          if (submittedAt !== undefined && version === this.editorVersion)
            this.refreshEditorOnReturn = true;
          const started = submittedAt ?? this.visit;
          submittedAt = started;
          try {
            const identity = await data.identity();
            if (!this.active(started, actor) || this.editorVersion !== version)
              throw Error('Settings editor closed.');
            return identity;
          } catch (error) {
            submittedAt = undefined;
            throw error;
          }
        },
        update: (patch, day) => write(() => data.update(patch, day)),
        rename: (name) => write(() => data.rename(name)),
      },
      {
        profileSaved: () => undefined,
        renamed: () => undefined,
        back: () => {
          if (onPage()) this.back();
        },
        navigate: (path) => (onPage() ? this.router.navigateByUrl(path) : Promise.resolve(false)),
      },
    );
    if (!active()) {
      next.dispose();
      return;
    }
    this.editor = next;
    this.ready = visit;
    const fresh = this.sources.state();
    if (fresh)
      next.update({ profile: fresh.profile, today: fresh.today, name: fresh.account.name });
  }
}
