import type { ManagementLease } from '../standalone/data';
import { managementEditorRoute, type ManagementEditorRoute } from './document-route';
import type { EditorPanel, EditorHost } from './editor-host';

interface EditorContext {
  target: number;
  online: boolean;
  configured: boolean;
}
interface DocumentHost {
  navigateApproved(path: string, replace: boolean): Promise<boolean>;
  backApproved(): Promise<boolean>;
  changed: EditorHost['changed'];
}
type Open = (
  root: HTMLElement,
  route: ManagementEditorRoute,
  lease: ManagementLease,
  host: EditorHost,
  target: number,
) => Promise<EditorPanel>;

interface Visit {
  url: string;
  route: ManagementEditorRoute;
  active: boolean;
  root: HTMLElement;
  ready: Promise<EditorPanel | null>;
  panel?: EditorPanel;
}

export class ManagementEditorLayer {
  private visit?: Visit;
  private concealed: { element: HTMLElement; inert: boolean; hidden: boolean }[] = [];
  private returnFocus?: { element: HTMLElement; scope: HTMLElement; label: string | null };
  private context?: EditorContext;
  private disposed = false;
  private version = 0;

  constructor(
    private readonly lease: ManagementLease,
    private readonly host: DocumentHost,
    private readonly open: Open = (...args) =>
      import('./entry').then((m) => m.openManagementEditor(...args)),
  ) {}
  get activeUrl(): string | null {
    return this.visit?.url ?? null;
  }

  async show(
    app: HTMLElement,
    url: string,
    context: EditorContext,
    current: () => boolean,
    commitEntry?: () => void,
  ): Promise<boolean> {
    const route = managementEditorRoute(url);
    if (!route || this.disposed || !current() || !this.lease.isCurrent()) return false;
    const version = ++this.version;
    this.context = { ...context };
    try {
      const visit =
        this.visit && sameForm(this.visit.route, route)
          ? this.visit
          : this.begin(app, url, route, context.target);
      const panel = visit.panel ?? (await visit.ready);
      if (this.visit !== visit || version !== this.version) return false;
      if (!panel || !current() || !this.lease.isCurrent()) {
        this.close();
        return false;
      }
      panel.target(this.context.target);
      panel.availability(this.context.online, this.context.configured);
      commitEntry?.();
      visit.url = url;
      visit.active = true;
      visit.root.inert = false;
      return true;
    } catch (error) {
      if (version !== this.version) return false;
      this.close();
      throw error;
    }
  }
  private begin(
    app: HTMLElement,
    url: string,
    route: ManagementEditorRoute,
    calories: number,
  ): Visit {
    if (this.visit) this.drop();
    else {
      const trigger = document.activeElement;
      if (trigger instanceof HTMLElement && app.contains(trigger)) {
        this.returnFocus = {
          element: trigger,
          scope: trigger.closest<HTMLElement>('[data-rust-startup],app-retained-management') ?? app,
          label: trigger.getAttribute('aria-label'),
        };
      }
      for (const element of Array.from(app.children)) {
        if (!(element instanceof HTMLElement)) continue;
        this.concealed.push({
          element,
          inert: element.inert,
          hidden: element.classList.contains('ion-page-hidden'),
        });
        element.inert = true;
        element.classList.add('ion-page-hidden');
      }
    }
    const root = document.createElement('div');
    root.className = 'ion-page';
    root.inert = true;
    root.dataset['rustManagementEditor'] = route.kind;
    app.append(root);
    const visit: Visit = { url, root, route, active: false, ready: Promise.resolve(null) };
    this.visit = visit;
    const owns = (): boolean => !this.disposed && this.visit === visit && this.lease.isCurrent();
    visit.ready = this.open(
      root,
      route,
      {
        ...this.lease,
        isCurrent: owns,
        expire: () => {
          if (this.visit === visit && !this.disposed) this.lease.expire?.();
        },
      },
      {
        navigate: (path) =>
          owns() && visit.active ? this.host.navigateApproved(path, false) : Promise.resolve(false),
        back: () => (owns() && visit.active ? this.host.backApproved() : Promise.resolve(false)),
        changed: (tab, id, op, updated) => {
          if (owns()) this.host.changed(tab, id, op, updated);
        },
      },
      calories,
    ).then(async (panel) => {
      if (!owns()) {
        await panel.dispose();
        return null;
      }
      visit.panel = panel;
      return panel;
    });
    return visit;
  }

  async guard(destination: string): Promise<boolean> {
    const visit = this.visit;
    if (!visit || !visit.active) return true;
    const route = managementEditorRoute(destination);
    if (route && sameForm(visit.route, route)) return true;
    const panel = visit.panel;
    if (!panel || !this.lease.isCurrent()) return false;
    const allowed = await panel.guard(destination);
    return allowed && this.visit === visit && this.lease.isCurrent();
  }
  back(): boolean {
    const v = this.visit;
    if (!v) return false;
    if (!v.active) {
      if (location.pathname + location.search + location.hash === v.url)
        void this.host.backApproved();
      else this.close();
      return true;
    }
    if (this.lease.isCurrent()) void v.panel?.back();
    return true;
  }
  async refresh(): Promise<void> {
    const visit = this.visit;
    if (!visit) return;
    const panel = visit.panel ?? (await visit.ready);
    if (panel && this.visit === visit && this.lease.isCurrent()) await panel.refresh();
  }
  availability(online: boolean, configured: boolean): void {
    if (this.context) Object.assign(this.context, { online, configured });
    this.visit?.panel?.availability(online, configured);
  }
  target(value: number): void {
    if (this.context) this.context.target = value;
    this.visit?.panel?.target(value);
  }
  private drop(): void {
    const visit = this.visit;
    this.visit = undefined;
    visit?.root.remove();
    if (visit?.panel) void visit.panel.dispose();
  }
  close(): void {
    this.version++;
    this.drop();
    for (const { element, inert, hidden } of this.concealed) {
      element.inert = inert;
      element.classList.toggle('ion-page-hidden', hidden);
    }
    this.concealed = [];
    const source = this.returnFocus;
    this.returnFocus = undefined;
    if (source)
      requestAnimationFrame(() => {
        if (
          this.disposed ||
          this.visit ||
          !this.lease.isCurrent() ||
          document.activeElement !== document.body
        )
          return;
        if (!source.scope.isConnected || !source.scope.getClientRects().length) return;
        const equivalent = source.label
          ? Array.from(source.scope.querySelectorAll<HTMLElement>('[aria-label]')).find(
              (e) => e.getAttribute('aria-label') === source.label && e.getClientRects().length,
            )
          : undefined;
        const focus =
          source.element.isConnected && source.element.getClientRects().length
            ? source.element
            : (equivalent ?? source.scope.querySelector<HTMLElement>('.search-input'));
        focus?.focus({ preventScroll: true });
      });
  }
  free(): void {
    this.disposed = true;
    this.close();
  }
}

function sameForm(a: ManagementEditorRoute, b: ManagementEditorRoute): boolean {
  return a.kind === b.kind && a.id === b.id && (a.kind === 'ingredient' || a.aiEntry === b.aiEntry);
}
