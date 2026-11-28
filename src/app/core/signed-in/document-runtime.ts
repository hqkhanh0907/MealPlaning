import { localIsoDate } from '../utils/local-date';

type EventName = 'databaseReady' | 'start' | 'visibility' | 'clock' | 'status' | 'seed' | 'stop';
type Action =
  | { type: 'scheduleSeed' | 'scheduleDay' | 'scheduleStatus'; ms: number }
  | {
      type:
        | 'clearDayTimer'
        | 'reminders'
        | 'localDay'
        | 'status'
        | 'splash'
        | 'statusBar'
        | 'startNetwork'
        | 'cleanAi'
        | 'seed';
    };
export interface SignedInPolicy {
  step(event: EventName, visible: boolean, date: string, untilMidnight: number): string;
  free(): void;
}
export interface SignedInHost {
  binding(): string | null;
  reminders(): void;
  day(now: Date, date: string): void;
  status(): void;
  splash(): void;
  statusBar(): void;
  network: { start(): Promise<void>; stop(): Promise<void> };
  cleanAi(): void;
  seed(): void;
}
export interface SignedInDocument {
  databaseReady(): void;
  start(): void;
  dispose(): void;
}
interface Owner {
  binding: string;
  replaceHost(next: SignedInHost): void;
  lease: symbol;
  start(): void;
  databaseReady(): void;
  dispose(): void;
}
const owners = new WeakMap<Document, Owner>();

export function acquireSignedInDocument(
  doc: Document,
  binding: string,
  host: SignedInHost,
  create: () => SignedInPolicy,
): SignedInDocument {
  let owner = owners.get(doc);
  if (owner && owner.binding !== binding) {
    owner.dispose();
    owner = undefined;
  }
  if (owner) owner.replaceHost(host);
  else {
    owner = attach(doc, binding, host, create());
    owners.set(doc, owner);
  }
  const active = owner;
  const lease = Symbol();
  active.lease = lease;
  return {
    databaseReady: () => {
      if (active.lease === lease) active.databaseReady();
    },
    start: () => {
      if (active.lease === lease) active.start();
    },
    dispose: () => {
      if (active.lease === lease) active.dispose();
    },
  };
}

function attach(doc: Document, binding: string, host: SignedInHost, policy: SignedInPolicy): Owner {
  const win = doc.defaultView!;
  let dayTimer: number | undefined, seedTimer: number | undefined, statusTimer: number | undefined;
  let mounted = false,
    disposed = false,
    networkStarted = false;
  const visible = (): void => dispatch('visibility');
  const leave = (event: PageTransitionEvent): void => {
    if (!event.persisted) dispose();
  };
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (owners.get(doc) === owner) owners.delete(doc);
    win.clearTimeout(dayTimer);
    win.clearTimeout(seedTimer);
    win.clearInterval(statusTimer);
    doc.removeEventListener('visibilitychange', visible);
    win.removeEventListener('pageshow', visible);
    win.removeEventListener('pagehide', leave);
    if (networkStarted) void host.network.stop();
    policy.step('stop', false, '', 0);
    policy.free();
  }
  function dispatch(event: EventName): void {
    if (disposed) return;
    if (host.binding() !== binding) {
      dispose();
      return;
    }
    const now = new Date();
    const iso = localIsoDate(now);
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const actions: Action[] = JSON.parse(
      policy.step(event, !doc.hidden, iso, midnight.getTime() - now.getTime()),
    );
    for (const action of actions) {
      if (disposed || host.binding() !== binding) {
        dispose();
        return;
      }
      switch (action.type) {
        case 'clearDayTimer':
          win.clearTimeout(dayTimer);
          break;
        case 'scheduleSeed':
          seedTimer = win.setTimeout(() => dispatch('seed'), action.ms);
          break;
        case 'scheduleDay':
          dayTimer = win.setTimeout(() => dispatch('clock'), action.ms);
          break;
        case 'scheduleStatus':
          statusTimer = win.setInterval(() => dispatch('status'), action.ms);
          break;
        case 'reminders':
          host.reminders();
          break;
        case 'localDay':
          host.day(now, iso);
          break;
        case 'status':
          host.status();
          break;
        case 'splash':
          host.splash();
          break;
        case 'statusBar':
          host.statusBar();
          break;
        case 'startNetwork':
          networkStarted = true;
          void host.network.start();
          break;
        case 'cleanAi':
          host.cleanAi();
          break;
        case 'seed':
          host.seed();
          break;
      }
    }
  }
  const owner: Owner = {
    binding,
    replaceHost(next): void {
      if (networkStarted && host.network !== next.network) {
        void host.network.stop();
        void next.network.start();
      }
      host = next;
    },
    lease: Symbol(),
    databaseReady(): void {
      dispatch('databaseReady');
    },
    start(): void {
      if (mounted || disposed) return;
      mounted = true;
      doc.addEventListener('visibilitychange', visible);
      win.addEventListener('pageshow', visible);
      dispatch('start');
    },
    dispose,
  };
  win.addEventListener('pagehide', leave);
  return owner;
}
