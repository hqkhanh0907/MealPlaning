import { loadLeptosModule } from '../../../../core/leptos-module';
import { addIcons } from 'ionicons';
import { chevronForwardOutline, logOutOutline, syncOutline } from 'ionicons/icons';
import { profile } from '../settings.fixture';
import {
  REMINDER_SLOTS,
  WORKOUT_REMINDER,
  reminderTimeLabel,
} from '../../../../core/services/notifications/notification-schedule';
interface Session {
  action(a: string): Promise<void>;
  update(raw: string): void;
  enter(): Promise<void>;
  back(): boolean;
  free(): void;
  suspend(): void;
}
type Effect = (op: string, payload: unknown) => unknown;
const owner = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
const initial = {
  account: owner,
  generation: 'A1',
  profile,
  today: '2026-11-29',
  version: '1',
  sync: { status: 'saved', reason: '', lastSync: null, workoutConflict: null },
  conflictRef: 0,
  workoutEnabled: false,
  configured: false,
  groqSupported: true,
  reminders: [
    ...REMINDER_SLOTS.map((s) => ({ key: s.key, title: s.title, label: reminderTimeLabel(s) })),
    {
      key: 'workout',
      title: WORKOUT_REMINDER.title,
      label: reminderTimeLabel(WORKOUT_REMINDER) + ' vào ngày tập trong giáo án đang dùng.',
    },
  ],
};
async function start(port: Effect): Promise<{
  root: HTMLElement;
  s: Session;
  go: (type: string, p?: object) => Promise<void>;
  dispose: () => void;
}> {
  addIcons({ chevronForwardOutline, logOutOutline, syncOutline });
  const module = await loadLeptosModule();
  if (
    !('openStandaloneSettingsHome' in module) ||
    typeof module.openStandaloneSettingsHome !== 'function'
  )
    throw Error('Missing standalone Settings home');
  const root = document.createElement('app-leptos-settings');
  document.body.append(root);
  const s = module.openStandaloneSettingsHome(root, JSON.stringify(initial), port) as Session;
  return {
    root,
    s,
    go: (type: string, p = {}) => s.action(JSON.stringify({ ownerId: owner.id, type, ...p })),
    dispose: () => {
      s.free();
      root.remove();
    },
  };
}
describe('Settings home standalone owner and effects', () => {
  it('only checks notification permission on entry and cannot write the departed owner after the modal returns', async () => {
    const calls: string[] = [];
    let current = true,
      settle!: (granted: boolean) => void,
      arrive!: () => void;
    const arrived = new Promise<void>((r) => (arrive = r));
    const f = await start((op) => {
      if (op === 'isCurrent') return current;
      calls.push(op);
      if (op === 'requestPermission') {
        arrive();
        return new Promise<boolean>((r) => (settle = r));
      }
      return op === 'permission' ? false : undefined;
    });
    try {
      await f.s.enter();
      expect(calls).toEqual(['refreshStatus', 'permission']);
      expect(f.root.textContent).toContain('Các giờ nhắc đã chọn đang tạm dừng.');
      const pending = f.go('toggle', { key: 'lunch', enabled: true });
      await arrived;
      current = false;
      settle(true);
      await pending;
      expect(calls).toEqual(['refreshStatus', 'permission', 'requestPermission']);
      expect(f.root.hidden).toBeTrue();
    } finally {
      f.dispose();
    }
  });
  it('loads the selected device only once, supports cancel and removes only a confirmed remote session', async () => {
    const rows = [
      { id: 'current111', label: 'Máy A', current: true, createdAt: '2026-10-01T08:00:00Z' },
      { id: 'remote222', label: 'Máy B', current: false, createdAt: '2026-11-01T08:00:00Z' },
    ];
    const calls: unknown[] = [];
    const f = await start((op, v) => {
      if (op === 'isCurrent') return true;
      calls.push([op, v]);
      return op === 'listDevices' ? rows : op === 'revokeDevice';
    });
    try {
      await f.go('load');
      expect(f.root.querySelectorAll('.device-row').length).toBe(2);
      await f.go('choose', { id: rows[0].id });
      expect(f.root.querySelector('[role=alertdialog]')).toBeNull();
      await f.go('choose', { id: rows[1].id });
      expect(f.root.querySelector('[role=alertdialog]')).not.toBeNull();
      expect(f.s.back()).toBeTrue();
      expect(calls.filter((v) => Array.isArray(v) && v[0] === 'revokeDevice')).toEqual([]);
      await f.go('choose', { id: rows[1].id });
      await f.go('revoke');
      expect(f.root.textContent).not.toContain('Máy B');
      expect(calls.filter((v) => Array.isArray(v) && v[0] === 'revokeDevice')).toEqual([
        ['revokeDevice', 'remote222'],
      ]);
    } finally {
      f.dispose();
    }
  });
});

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideIonicAngular, ToastController } from '@ionic/angular/standalone';
import { AccountSession } from '../../../../core/account/account-session';
import { AccountSync } from '../../../../core/account/account-sync';
import type { DeviceSessionSummary, SyncStatus } from '../../../../core/account/native-account';
import type { WorkoutSyncConflict } from '../../../../core/account/workout-sync-conflict';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { LocalDay } from '../../../../core/stores/local-day';
import { GroqCredentials } from '../../../../core/services/ai/groq-credentials';
import { LocalNotifications } from '../../../../core/services/notifications/local-notifications';
import { ReminderCoordinator } from '../../../../core/services/notifications/reminder-coordinator';
import { environment } from '../../../../../environments/environment';
import SettingsPage from '../../settings.page';
import { mountSettingsHomePanel } from './home-panel';
import type { SettingsHomePort, SettingsHomeState } from './home';
import { frame } from '../settings.fixture';

function surface(root: HTMLElement): unknown {
  const clean = (s: string | null): string => s?.replace(/\s+/gu, ' ').trim() ?? '';
  return {
    labels: Array.from(
      root.querySelectorAll(
        'h2,h3,ion-label>p,ion-note,ion-item>p,.device-note,.device-current,.workout-conflict__choice>p',
      ),
      (e) => clean(e.textContent),
    ),
    buttons: Array.from(
      root.querySelectorAll<HTMLElement>('ion-button,ion-item[button],.dialog-actions button'),
      (e) => [
        clean(e.querySelector('h3')?.textContent ?? e.textContent),
        (e as HTMLButtonElement).disabled ?? false,
        e.getAttribute('aria-label'),
      ],
    ),
    toggles: Array.from(root.querySelectorAll('ion-toggle'), (e) => [
      clean(e.textContent),
      e.checked,
    ]),
  };
}
describe('Plain Android settings home and original Angular host', () => {
  it('matches real controls for every sync status, device revoke/cancel, Groq results, failed logout and toggle sequence', async () => {
    const status = signal<SyncStatus>('saved'),
      reason = signal(''),
      workout = signal<WorkoutSyncConflict | null>(null),
      configured = signal(false);
    const today = '2026-11-29',
      lastSync = '2026-11-27T05:04:00Z';
    const devices: DeviceSessionSummary[] = [
      {
        id: 'nearest1234',
        label: 'Máy hiện tại',
        current: true,
        createdAt: lastSync,
        expiresAt: '',
      },
      { id: 'other5678', label: 'Máy phụ', current: false, createdAt: lastSync, expiresAt: '' },
    ];
    const oldCalls: string[] = [],
      newCalls: string[] = [];
    const capture = (list: string[], name: string, value: unknown = null): void => {
      list.push(JSON.stringify([name, value]));
    };
    await TestBed.configureTestingModule({
      imports: [SettingsPage],
      providers: [
        provideRouter([]),
        provideIonicAngular(),
        {
          provide: ProfileStore,
          useValue: {
            profile: signal(profile),
            updateProfile: async (p: unknown) => {
              capture(oldCalls, 'write', p);
            },
          },
        },
        {
          provide: AccountSession,
          useValue: {
            required: true,
            current: signal(owner),
            clear: async () => {
              capture(oldCalls, 'logout');
              throw Error('fixture');
            },
            listDeviceSessions: async () => {
              capture(oldCalls, 'load');
              return devices;
            },
            revokeDeviceSession: async (id: string) => {
              capture(oldCalls, 'revoke', id);
              return true;
            },
          },
        },
        {
          provide: AccountSync,
          useValue: {
            status,
            reason,
            lastSync: signal(lastSync),
            workoutConflict: workout,
            sync: async () => {
              capture(oldCalls, 'sync');
            },
            resolveConflict: async (v: boolean) => {
              capture(oldCalls, 'resolve', v);
            },
            resolveWorkoutConflict: async (v: unknown) => {
              capture(oldCalls, 'workout', v);
            },
            refreshStatus: async () => undefined,
          },
        },
        {
          provide: GroqCredentials,
          useValue: {
            supported: true,
            configured,
            configure: async () => {
              capture(oldCalls, 'key');
              return false;
            },
            remove: async () => {
              capture(oldCalls, 'remove');
              configured.set(false);
            },
          },
        },
        {
          provide: LocalNotifications,
          useValue: {
            requestPermission: async () => {
              capture(oldCalls, 'request');
              return true;
            },
            hasPermission: async () => true,
          },
        },
        {
          provide: ReminderCoordinator,
          useValue: {
            workoutEnabled: signal(false),
            refresh: async (v?: true) => {
              capture(oldCalls, 'refresh', v ?? null);
            },
          },
        },
        {
          provide: ToastController,
          useValue: { create: async () => ({ present: async () => undefined }) },
        },
      ],
    }).compileComponents();
    TestBed.inject(LocalDay).iso.set(today);
    const before = TestBed.createComponent(SettingsPage),
      old = before.nativeElement as HTMLElement;
    const root = document.createElement('div');
    document.body.append(root);
    const state = (): SettingsHomeState => ({
      account: owner,
      generation: 'A1',
      profile,
      today,
      version: environment.appVersion,
      workoutEnabled: false,
      configured: configured(),
      groqSupported: true,
      sync: { status: status(), reason: reason(), lastSync, workoutConflict: workout() },
    });
    const port: SettingsHomePort = {
      isCurrent: () => true,
      back: () => undefined,
      navigate: () => undefined,
      refreshStatus: async () => undefined,
      sync: async () => {
        capture(newCalls, 'sync');
      },
      resolve: async (v) => {
        capture(newCalls, 'resolve', v);
      },
      resolveWorkout: async (v) => {
        capture(newCalls, 'workout', v);
      },
      listDevices: async () => {
        capture(newCalls, 'load');
        return devices;
      },
      revokeDevice: async (id) => {
        capture(newCalls, 'revoke', id);
        return true;
      },
      permission: async () => true,
      requestPermission: async () => {
        capture(newCalls, 'request');
        return true;
      },
      saveNotification: async (k, on) => {
        capture(newCalls, 'write', { ['notif_' + k]: on ? 1 : 0 });
      },
      refreshAfterSave: async (v) => {
        capture(newCalls, 'refresh', v ?? null);
      },
      refreshReminders: async (v) => {
        capture(newCalls, 'refresh', v ?? null);
      },
      configureGroq: async () => {
        capture(newCalls, 'key');
        return { configured: false, cancelled: true };
      },
      removeGroq: async () => {
        capture(newCalls, 'remove');
        return { configured: false };
      },
      clearSession: async () => {
        capture(newCalls, 'logout');
        throw Error('fixture');
      },
      finishSignOut: async () => {
        throw Error('wrong redirect');
      },
      toast: async () => undefined,
    };
    const after = await mountSettingsHomePanel(root, state(), port);
    const equal = async (): Promise<void> => {
      before.detectChanges();
      after.update(state());
      await frame();
      await frame();
      before.detectChanges();
      expect(surface(root)).toEqual(surface(old));
    };
    const click = async (selector: string, label: string): Promise<void> => {
      for (const r of [old, root]) {
        const el = Array.from(r.querySelectorAll<HTMLElement>(selector)).find(
          (e) => e.textContent?.trim() === label,
        );
        if (!el) throw Error('Missing control ' + label);
        el.click();
      }
      await equal();
    };
    try {
      await after.enter();
      await equal();
      await click('ion-item', 'Đồng bộ ngay');
      await click('ion-button', 'Xem thiết bị đăng nhập');
      await click('ion-button', 'Thu hồi');
      await click('.dialog-actions button', 'Hủy');
      await click('ion-button', 'Thu hồi');
      await click('.dialog-actions button', 'Thu hồi');
      await click('ion-button', 'Nhập khóa');
      expect(root.textContent).not.toContain('Đã lưu khóa Groq.');
      await click('ion-item', 'Đăng xuất');
      expect(root.textContent).toContain('Chưa thể đăng xuất.');
      for (const r of [old, root]) {
        const t = r.querySelectorAll('ion-toggle')[1];
        t.checked = true;
        t.dispatchEvent(new CustomEvent('ionChange', { detail: { checked: true }, bubbles: true }));
        expect(t.checked).toBeFalse();
      }
      await equal();
      for (const next of [
        'idle',
        'working',
        'saved',
        'offline',
        'expired',
        'forbidden',
        'conflict',
        'error',
      ] as const) {
        status.set(next);
        await equal();
      }
      status.set('conflict');
      await equal();
      await click('ion-item', 'Dùng bản máy chủ');
      workout.set({
        operationId: 'op-1',
        revision: 7,
        items: [
          {
            kind: 'workout_set_field',
            key: 'reps',
            field: 'reps',
            sessionId: 's',
            sessionDate: today,
            exerciseName: 'Squat',
            setNumber: 2,
            local: 5,
            server: 7,
          },
        ],
      });
      await equal();
      await click('.workout-conflict__options ion-button', 'Máy này · 5 lần');
      await click('.workout-conflict ion-button', 'Áp dụng lựa chọn');
      expect(newCalls).toEqual(oldCalls);
    } finally {
      after.dispose();
      root.remove();
      before.destroy();
    }
  });
});

describe('Settings modal completions and account transitions', () => {
  it('keeps only the current permission result when a cold enter probe completes after the permission dialog', async () => {
    let pending!: (v: boolean) => void, read!: () => void;
    const started = new Promise<void>((r) => (read = r)),
      old = new Promise<boolean>((r) => (pending = r));
    const ops: string[] = [];
    const f = await start((op, v) => {
      if (op === 'isCurrent') return true;
      ops.push(op);
      if (op === 'permission') {
        read();
        return old;
      }
      if (op === 'requestPermission') return false;
      if (op === 'toast')
        expect(v).toEqual({
          message: 'Vui lòng vào Cài đặt > Ứng dụng > HealthMate AI > Thông báo để bật quyền.',
          duration: 4000,
        });
      return undefined;
    });
    try {
      const enter = f.s.enter();
      await started;
      await f.go('toggle', { key: 'lunch', enabled: true });
      pending(true);
      await enter;
      expect(f.root.textContent).toContain('Các giờ nhắc đã chọn đang tạm dừng.');
      expect(ops).toEqual(['refreshStatus', 'permission', 'requestPermission', 'toast']);
      await f.go('toggle', { key: 'morning', enabled: false });
      expect(ops.slice(-2)).toEqual(['saveNotification', 'refreshAfterSave']);
    } finally {
      f.dispose();
    }
  });
  it('preserves failed and repeated sign-out, disposes while pending, and delegates the signed-out check exactly once', async () => {
    let release!: () => void,
      started!: () => void,
      clears = 0,
      done = 0,
      current = true;
    const entered = new Promise<void>((r) => (started = r));
    const f = await start((op) => {
      if (op === 'isCurrent') return current;
      if (op === 'clearSession') {
        clears++;
        if (clears === 1) throw Error('clear failure');
        started();
        return new Promise<void>((r) => (release = r));
      }
      if (op === 'finishSignOut') {
        done++;
        expect(current).toBeFalse();
      }
      return undefined;
    });
    await f.go('signOut');
    expect(f.root.textContent).toContain('Chưa thể đăng xuất.');
    expect(done).toBe(0);
    const first = f.go('signOut');
    await entered;
    await f.go('signOut');
    expect(clears).toBe(2);
    f.dispose();
    current = false;
    release();
    await first;
    expect(done).toBe(1);
  });
  it('hides a stale same-owner generation, drops its late device reply and never shows the next account', async () => {
    let settle!: (rows: DeviceSessionSummary[]) => void, entered!: () => void;
    const started = new Promise<void>((r) => (entered = r));
    const f = await start((op) => {
      if (op === 'isCurrent') return true;
      if (op === 'listDevices') {
        entered();
        return new Promise<DeviceSessionSummary[]>((r) => (settle = r));
      }
      return undefined;
    });
    try {
      const opened = f.go('load');
      await started;
      f.s.update(
        JSON.stringify({
          ...initial,
          generation: 'A2',
          account: { ...owner, name: 'New identity' },
        }),
      );
      settle([
        { id: 'remote', label: 'Old private label', current: false, createdAt: '', expiresAt: '' },
      ]);
      await opened;
      expect(f.root.hidden).toBeTrue();
      expect(f.root.textContent).not.toContain('New identity');
      expect(f.root.textContent).not.toContain('Old private label');
    } finally {
      f.dispose();
    }
  });
  it('rejects choices for a replaced conflict even when its text and account remain the same', async () => {
    const go = jasmine.createSpy('resolve');
    const f = await start((op, v) =>
      op === 'isCurrent' ? true : op === 'resolveWorkout' ? go(v) : undefined,
    );
    const conflict = {
      operationId: 'op',
      revision: 2,
      items: [{ key: 'a', local: 6, server: 7, kind: 'workout_set_field' }],
    };
    try {
      f.s.update(
        JSON.stringify({
          ...initial,
          conflictRef: 2,
          sync: { ...initial.sync, status: 'conflict', workoutConflict: conflict },
        }),
      );
      await f.go('resolveWorkout', { version: 1, choices: { a: 'server' } });
      await f.go('resolveWorkout', { version: 2, choices: { a: 'arbitrary' } });
      expect(go).not.toHaveBeenCalled();
      await f.go('resolveWorkout', { version: 2, choices: { a: 'local' } });
      expect(go).toHaveBeenCalledOnceWith({ a: 'local' });
    } finally {
      f.dispose();
    }
  });
});

import {
  openSyncController,
  type SyncTransport,
  type SyncView,
} from '../../../../core/account/sync-controller';
import type { NativeSyncState } from '../../../../core/account/native-account';

describe('Standalone settings and the document Rust account sync controller', () => {
  it('coalesces concurrent sync taps and sends conflict choices with their real operation and revision', async () => {
    const module = await loadLeptosModule(),
      ownerId = owner.id,
      generation = 'A1';
    const conflict: WorkoutSyncConflict = {
      operationId: 'frozen-op',
      revision: 19,
      items: [
        {
          kind: 'workout_set_field',
          key: 'k',
          sessionId: 's',
          sessionDate: '2026-11-29',
          exerciseName: 'Squat',
          setNumber: 1,
          field: 'reps',
          local: 4,
          server: 5,
        },
      ],
    };
    let view: SyncView = { status: 'idle', lastSync: null, reason: '', workoutConflict: null },
      home: Session | undefined,
      begin!: () => void,
      finish!: (s: NativeSyncState) => void;
    const entered = new Promise<void>((r) => (begin = r));
    let sent = 0;
    const resolved: unknown[] = [];
    const native: SyncTransport = {
      status: async () => ({ status: 'saved' }),
      syncNow: async () => {
        sent++;
        begin();
        return new Promise((r) => (finish = r));
      },
      resolveConflict: async () => ({ status: 'saved' }),
      resolveWorkoutConflict: async (v) => {
        resolved.push(v);
        return { status: 'saved' };
      },
    };
    const sync = openSyncController(
      {
        binding: () => ({ ownerId, generation, key: JSON.stringify([ownerId, generation]) }),
        required: () => true,
        schemaReady: () => true,
        prepare: async () => undefined,
        online: () => true,
        publish(v) {
          view = v;
          home?.update(
            JSON.stringify({ ...initial, sync: v, conflictRef: v.workoutConflict ? 1 : 0 }),
          );
        },
        reload: () => undefined,
      },
      native,
      module,
    );
    if (!sync) throw Error('Missing real Rust sync controller.');
    const f = await start((op, v) => {
      if (op === 'isCurrent') return true;
      if (op === 'sync') return sync.transfer('sync', null, true);
      if (op === 'resolveWorkout')
        return sync.transfer('workout', v as Record<string, 'server' | 'local'>, true);
      return undefined;
    });
    home = f.s;
    try {
      await sync.initialize(false);
      const first = f.go('sync');
      const second = f.go('sync');
      await entered;
      expect(sent).toBe(1);
      finish({ status: 'conflict', workoutConflict: conflict });
      await Promise.all([first, second]);
      expect(view.status).toBe('conflict');
      await f.go('resolveWorkout', { version: 1, choices: { k: 'server' } });
      expect(resolved).toEqual([
        {
          ownerId,
          generation,
          resolution: { operationId: 'frozen-op', revision: 19, choices: { k: 'server' } },
        },
      ]);
    } finally {
      home = undefined;
      f.dispose();
      sync.free();
    }
  });
});

describe('Settings device-key and device-list feedback', () => {
  it('publishes Groq success only for the completed native action, keeps cancel quiet and makes busy taps inert', async () => {
    let configured = false,
      settle!: (v: unknown) => void,
      began!: () => void;
    const calls: string[] = [];
    const opened = new Promise<void>((r) => (began = r));
    const f = await start((op) => {
      if (op === 'isCurrent') return true;
      calls.push(op);
      if (op === 'configureGroq') {
        began();
        return new Promise((r) => (settle = r));
      }
      if (op === 'removeGroq') {
        configured = false;
        return { configured };
      }
      return undefined;
    });
    try {
      const creating = f.go('keyConfigure');
      await opened;
      await f.go('keyRemove');
      await f.go('keyConfigure');
      expect(calls).toEqual(['configureGroq']);
      configured = true;
      settle({ configured });
      await creating;
      expect(f.root.textContent).toContain('Đã lưu khóa Groq.');
      expect(f.root.textContent).toContain('Gỡ khóa Groq');
      await f.go('keyRemove');
      expect(calls).toEqual(['configureGroq', 'removeGroq']);
      expect(f.root.textContent).toContain('Đã gỡ khóa Groq.');
      expect(f.root.textContent).not.toContain('Đã lưu khóa trên thiết bị');
    } finally {
      f.dispose();
    }
  });
  it('distinguishes offline from an expired or forbidden device session, and returns to the account route', async () => {
    let code = 'offline';
    const paths: string[] = [];
    const f = await start((op, v) => {
      if (op === 'isCurrent') return true;
      if (op === 'listDevices') throw Object.assign(Error(), { code });
      if (op === 'navigate') paths.push(String(v));
      return undefined;
    });
    try {
      await f.go('load');
      expect(f.root.textContent).toContain('Kết nối mạng để quản lý thiết bị.');
      expect(f.root.textContent).not.toContain('Đăng nhập lại để quản lý thiết bị.');
      for (code of ['session_expired', 'session_revoked', 'account_forbidden']) {
        await f.go('load');
        expect(f.root.textContent).toContain('Đăng nhập lại để quản lý thiết bị.');
      }
      await f.go('login');
      expect(paths).toEqual(['/account']);
    } finally {
      f.dispose();
    }
  });
});

describe('A committed reminder after leaving Settings', () => {
  for (const replacement of ['same', 'other-owner', 'other-generation']) {
    it(
      'reconciles only the initiating account after confirmed save and Back with ' + replacement,
      async () => {
        let account = owner.id,
          generation = 'A1',
          wrote = 0,
          checks = 0,
          scheduled = 0;
        let started!: () => void, commit!: () => void;
        const entered = new Promise<void>((r) => (started = r)),
          delay = new Promise<void>((r) => (commit = r));
        const f = await start((op, value) => {
          if (op === 'isCurrent') return account === owner.id && generation === 'A1';
          if (op === 'requestPermission') return true;
          if (op === 'saveNotification') {
            wrote++;
            started();
            return delay;
          }
          if (op === 'refreshAfterSave') {
            checks++;
            expect(value).toBeTrue();
            if (account === owner.id && generation === 'A1') scheduled++;
          }
          return undefined;
        });
        const write = f.go('toggle', { key: 'lunch', enabled: true });
        await entered;
        f.dispose();
        if (replacement === 'other-owner') account = 'bbbbbbbbbbbbbbb';
        if (replacement === 'other-generation') generation = 'A2';
        commit();
        await write;
        expect(wrote).toBe(1);
        expect(checks).toBe(1);
        expect(scheduled).toBe(replacement === 'same' ? 1 : 0);
      },
    );
  }
  it('never starts a write from a permission dialog belonging to an earlier visit in the same account', async () => {
    let started!: () => void, grant!: (value: boolean) => void;
    const entered = new Promise<void>((r) => (started = r)),
      delay = new Promise<boolean>((r) => (grant = r));
    const effects: string[] = [];
    const f = await start((op) => {
      if (op === 'isCurrent' || op === 'permission') return true;
      if (op === 'requestPermission') {
        started();
        return delay;
      }
      if (op === 'saveNotification' || op === 'refreshAfterSave') effects.push(op);
      return undefined;
    });
    try {
      const toggle = f.go('toggle', { key: 'lunch', enabled: true });
      await entered;
      f.s.suspend();
      await f.s.enter();
      grant(true);
      await toggle;
      expect(effects).toEqual([]);
    } finally {
      f.dispose();
    }
  });
  it('never schedules a rejected write and resumes without creating a new preferences write', async () => {
    const calls: string[] = [];
    const f = await start((op) => {
      if (op === 'isCurrent' || op === 'requestPermission') return true;
      calls.push(op);
      if (op === 'saveNotification') throw Error('commit rejected');
      return undefined;
    });
    try {
      await expectAsync(f.go('toggle', { key: 'lunch', enabled: true })).toBeRejected();
      expect(calls).toEqual(['saveNotification']);
      await f.go('resume');
      expect(calls).toEqual(['saveNotification', 'refreshReminders']);
    } finally {
      f.dispose();
    }
  });
});
