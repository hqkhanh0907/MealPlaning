interface EditorEntry {
  url: string;
  state: unknown;
  position?: number;
}

function position(): number | undefined {
  const navigation = (window as Window & { navigation?: { currentEntry?: { index: number } } })
    .navigation;
  return navigation?.currentEntry?.index;
}

export class EditorHistory {
  private entry?: EditorEntry;
  private approved?: string;
  private cancelTraversal?: () => void;

  record(url: string, action: 'push' | 'replace' | 'pop' | 'initial'): void {
    const previous = location.pathname + location.search + location.hash;
    if (previous !== url && action === 'push')
      history.pushState({ healthmateEditorParent: previous }, '', url);
    else if (previous !== url && action === 'replace') history.replaceState(history.state, '', url);
    this.entry = { url, state: history.state, position: position() };
  }

  back(fallback: () => Promise<boolean>): Promise<boolean> {
    const parent = history.state?.healthmateEditorParent;
    if (typeof parent !== 'string' || history.length <= 1) return fallback();
    this.approved = parent;
    history.back();
    return Promise.resolve(true);
  }

  consumeApproval(url: string): boolean {
    const target = this.approved;
    this.approved = undefined;
    return target === url;
  }

  async holdTraversal(destination: string): Promise<(() => void) | null> {
    const entry = this.entry;
    if (!entry || location.pathname + location.search + location.hash !== destination) return null;
    const now = position();
    let replayDelta = -1;
    if (
      typeof now === 'number' &&
      typeof entry.position === 'number' &&
      now >= 0 &&
      entry.position >= 0 &&
      now !== entry.position
    ) {
      const distance = entry.position - now;
      this.cancelTraversal?.();
      const restored = await new Promise<boolean>((resolve) => {
        const finish = (success: boolean): void => {
          window.removeEventListener('popstate', arrived);
          window.removeEventListener('pagehide', cancel);
          this.cancelTraversal = undefined;
          resolve(success);
        };
        const arrived = (): void =>
          finish(location.pathname + location.search + location.hash === entry.url);
        const cancel = (): void => finish(false);
        this.cancelTraversal = cancel;
        window.addEventListener('popstate', arrived, { once: true });
        window.addEventListener('pagehide', cancel, { once: true });
        history.go(distance);
      });
      if (!restored || this.entry !== entry) return null;
      replayDelta = -distance;
    } else {
      history.pushState(entry.state, '', entry.url);
    }
    return () => {
      if (this.entry !== entry) return;
      this.approved = destination;
      history.go(replayDelta);
    };
  }

  clear(): void {
    this.cancelTraversal?.();
    this.entry = undefined;
    this.approved = undefined;
  }
}
