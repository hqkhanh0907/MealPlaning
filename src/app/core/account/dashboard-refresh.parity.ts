import { loadLeptosModule } from '../leptos-module';
import { readAccountDashboard, type NativeDashboardSummary } from './dashboard-read';
import type { RefreshTicket as Ticket } from './dashboard-refresh';
type Bridge = (name: string, value?: unknown) => unknown;
type Run = (ticket: Ticket, bridge: Bridge) => Promise<void>;
const start: Ticket = { request: 1, owner: 'owner-a', generation: 'a1', date: '2026-11-28' };
interface PartialSnapshot {
  ownerId: string | null;
  date: string;
  totals: { calories: number };
}
const snapshot = (date = start.date, owner = start.owner): PartialSnapshot => ({
  ownerId: owner,
  date,
  totals: { calories: 73 },
});
function deferred<T>(): {
  promise: Promise<T>;
  finish: (v: T) => void;
  fail: (e: unknown) => void;
} {
  let finish!: (v: T) => void, fail!: (e: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { promise, finish, fail };
}
describe('Android Dashboard refresh with the production Rust controller', () => {
  let run: Run;
  beforeAll(async () => {
    const module = await loadLeptosModule();
    run = (module as typeof module & { refreshAndroidDashboard: Run }).refreshAndroidDashboard;
    expect(typeof run)
      .withContext('actual WASM refresh controller')
      .toBe('function');
  });
  function fixture(): {
    bridge: Bridge;
    read: (f: () => Promise<unknown>) => void;
    current: (t: Ticket) => void;
    state: () => {
      value: number;
      failed: boolean;
      localCalls: number;
      finishes: number;
      nativeCalls: number;
    };
  } {
    let current = { ...start },
      value = 0,
      failed = false,
      localCalls = 0,
      finishes = 0,
      nativeCalls = 0;
    let read: () => Promise<unknown> = async () => snapshot();
    const bridge: Bridge = (name, arg) => {
      switch (name) {
        case 'current':
          return current;
        case 'native':
          nativeCalls++;
          return read();
        case 'local':
          localCalls++;
          return Promise.resolve(42);
        case 'publishNative':
          value = (arg as ReturnType<typeof snapshot>).totals.calories;
          return;
        case 'publishLocal':
          value = arg as number;
          return;
        case 'finish':
          finishes++;
          failed = Boolean(arg);
          return;
        default:
          throw Error(name);
      }
    };
    return {
      bridge,
      read: (f: typeof read) => (read = f),
      current: (t: Ticket) => (current = t),
      state: () => ({ value, failed, localCalls, finishes, nativeCalls }),
    };
  }
  it('ignores a late day, generation, owner, or request result before publishing', async () => {
    for (const next of [
      { request: 2 },
      { date: '2026-11-29' },
      { owner: 'owner-b' },
      { generation: 'a2' },
    ]) {
      const f = fixture(),
        hold = deferred<unknown>();
      f.read(() => hold.promise);
      const job = run(start, f.bridge);
      await Promise.resolve();
      expect(f.state().nativeCalls).toBe(1);
      f.current({ ...start, ...next });
      hold.finish(snapshot());
      await job;
      expect(f.state()).toEqual({
        value: 0,
        failed: false,
        localCalls: 0,
        finishes: 0,
        nativeCalls: 1,
      });
    }
  });
  it('preserves values across failures, finishes only the current request and then retries', async () => {
    const f = fixture();
    f.read(async () => {
      throw { code: 'dashboard_database_unavailable' };
    });
    await run(start, f.bridge);
    expect(f.state().failed).toBeTrue();
    expect(f.state().value).toBe(0);
    f.read(async () => snapshot());
    await run(start, f.bridge);
    expect(f.state().value).toBe(73);
    for (const code of [
      'dashboard_session_changed',
      'dashboard_read_failed',
      'dashboard_database_unavailable',
    ]) {
      f.read(async () => {
        throw { code };
      });
      await run(start, f.bridge);
      expect(f.state().failed).toBeTrue();
      expect(f.state().value).toBe(73);
      expect(f.state().localCalls).toBe(0);
    }
    f.read(async () => snapshot());
    await run(start, f.bridge);
    expect(f.state().failed).toBeFalse();
  });
  it('matches existing readAccountDashboard fallback and owner/date validation', async () => {
    for (const code of [
      'UNIMPLEMENTED',
      'dashboard_native_unavailable',
      'dashboard_session_revoked',
      'dashboard_read_failed',
    ]) {
      const f = fixture(),
        fail = async (): Promise<never> => {
          throw { code };
        };
      f.read(fail);
      const fallback = await readAccountDashboard(start.date, start.owner!, fail).then(
        (value) => value === null,
        () => false,
      );
      await run(start, f.bridge);
      expect(f.state().localCalls).toBe(Number(fallback));
      expect(f.state().failed).toBe(!fallback);
    }
    for (const wrong of [snapshot('2026-11-29'), snapshot(start.date, 'owner-b')]) {
      const f = fixture();
      f.read(async () => wrong);
      await expectAsync(
        readAccountDashboard(start.date, start.owner!, async () => wrong as NativeDashboardSummary),
      ).toBeRejected();
      await run(start, f.bridge);
      expect(f.state().failed).toBeTrue();
      expect(f.state().localCalls).toBe(0);
    }
  });
  it('does not start the fallback reader for a stale native error, or publish a stale local read', async () => {
    const f = fixture(),
      hold = deferred<unknown>();
    f.read(() => hold.promise);
    const old = run(start, f.bridge);
    await Promise.resolve();
    f.current({ ...start, request: 2 });
    hold.fail({ code: 'UNIMPLEMENTED' });
    await old;
    expect(f.state().localCalls).toBe(0);
    expect(f.state().finishes).toBe(0);
    const next = fixture(),
      local = deferred<unknown>(),
      entered = deferred<boolean>();
    next.read(async () => {
      throw { code: 'UNIMPLEMENTED' };
    });
    const active = run(start, (name, arg) => {
      if (name === 'local') {
        entered.finish(true);
        return local.promise;
      }
      return next.bridge(name, arg);
    });
    await entered.promise;
    next.current({ ...start, generation: 'a2' });
    local.finish(42);
    await active;
    expect(next.state().value).toBe(0);
    expect(next.state().finishes).toBe(0);
  });
});
