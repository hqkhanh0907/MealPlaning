import type { UserProfile } from '../../../../core/models/user-profile.model';
import type { SettingsKind } from '../settings-renderer';
import type { SettingsPanel } from './panel';

type HistoryAction = 'initial' | 'push' | 'replace' | 'pop';

export class SettingsLayer {
  private panel?: SettingsPanel;
  private pending?: Promise<SettingsPanel>;
  private host?: HTMLElement;
  private concealed: { element: HTMLElement; inert: boolean; hidden: boolean }[] = [];
  private visit = 0;
  private disposed = false;
  activeUrl: string | null = null;

  constructor(
    private readonly create: () => Promise<SettingsPanel>,
    private readonly navigate: (path: string, replace: boolean) => Promise<boolean>,
  ) {}

  async show(
    app: HTMLElement,
    url: string,
    kind: SettingsKind,
    action: HistoryAction,
    current: () => boolean,
  ): Promise<boolean> {
    if (this.disposed) return false;
    const visit = ++this.visit;
    this.pending ??= this.create()
      .then((panel) => {
        if (this.disposed) {
          panel.free();
          throw Error('Settings document closed.');
        }
        this.panel = panel;
        return panel;
      })
      .catch((error: unknown) => {
        this.pending = undefined;
        throw error;
      });
    const panel = await this.pending;
    if (visit !== this.visit || !current()) return false;
    if (!this.host) {
      this.host = document.createElement('div');
      this.host.className = 'ion-page';
      this.host.dataset['rustStartup'] = 'settings';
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
      app.append(this.host);
    }
    this.host.inert = true;
    try {
      await panel.show(this.host, kind);
    } catch (error) {
      if (visit === this.visit) this.close();
      throw error;
    }
    if (visit !== this.visit || !current()) {
      if (visit === this.visit) this.close();
      return false;
    }
    const previous = location.pathname + location.search + location.hash;
    if (previous !== url && action === 'push') {
      history.pushState({ healthmateSettingsParent: previous }, '', url);
    } else if (previous !== url && action === 'replace') {
      history.replaceState(history.state, '', url);
    }
    this.activeUrl = url;
    this.host.inert = false;
    return true;
  }

  back(): boolean {
    if (!this.host) return false;
    if (!this.host.inert) return !!this.panel?.back();
    if (this.activeUrl) this.returnToParent();
    else this.close();
    return true;
  }

  returnToParent(): void {
    if (!this.host || !this.activeUrl) return;
    if (typeof history.state?.healthmateSettingsParent === 'string' && history.length > 1) {
      history.back();
    } else {
      const home = this.activeUrl.split(/[?#]/, 1)[0].replace(/\/$/, '') === '/settings';
      void this.navigate(home ? '/tabs/dashboard' : '/settings', true);
    }
  }

  profile(value: UserProfile): void {
    this.panel?.profile(value);
  }
  day(value: string): void {
    this.panel?.day(value);
  }

  close(): void {
    ++this.visit;
    this.activeUrl = null;
    this.panel?.suspend();
    this.host?.remove();
    this.host = undefined;
    for (const { element, inert, hidden } of this.concealed) {
      element.inert = inert;
      element.classList.toggle('ion-page-hidden', hidden);
    }
    this.concealed = [];
  }

  free(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    this.panel?.free();
    this.panel = undefined;
  }
}
