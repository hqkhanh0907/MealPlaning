interface Attempt {
  destination: string;
  effect: { url: string };
  result: Promise<boolean>;
  finish(allowed: boolean): void;
}

export class EditorRouteGuard {
  private pending?: Attempt;

  get waiting(): boolean {
    return !!this.pending;
  }

  request(
    destination: string,
    discardOpen: boolean,
    begin: (path: string) => void | Promise<void>,
  ): Promise<boolean> {
    const previous = this.pending;
    if (previous?.destination === destination) return previous.result;
    if (discardOpen && !previous) return Promise.resolve(false);
    previous?.finish(false);
    let finish!: (allowed: boolean) => void;
    const result = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const effect = previous?.effect ?? { url: destination };
    this.pending = { destination, effect, result, finish };
    if (!previous) {
      try {
        void Promise.resolve(begin(destination)).catch(() => {
          if (this.pending?.effect === effect) this.cancel();
        });
      } catch {
        this.cancel();
      }
    }
    return result;
  }

  rendered(kind: string, effects: readonly { op: string; url?: string }[]): void {
    const pending = this.pending;
    if (
      pending &&
      kind !== 'discard' &&
      !effects.some((e) => e.op === 'navigate' && e.url === pending.effect.url)
    ) {
      this.cancel();
    }
  }

  consume(url: string): boolean {
    if (this.pending?.effect.url !== url) return false;
    this.pending.finish(true);
    this.pending = undefined;
    return true;
  }

  cancel(): void {
    this.pending?.finish(false);
    this.pending = undefined;
  }
}
