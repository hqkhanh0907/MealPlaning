import { provideHttpClient } from '@angular/common/http';
import { provideLocationMocks } from '@angular/common/testing';
import { Component, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, RouteReuseStrategy } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Capacitor } from '@capacitor/core';
import {
  IonApp,
  IonRouterOutlet,
  IonicRouteStrategy,
  provideIonicAngular,
  ToastController,
} from '@ionic/angular/standalone';
import { ACCOUNT_AUTH_PORT } from '../../../../core/account/account-auth-port';
import { AccountSession, type AccountIdentity } from '../../../../core/account/account-session';
import { AccountSync } from '../../../../core/account/account-sync';
import type { UserProfile } from '../../../../core/models/user-profile.model';
import { GroqCredentials } from '../../../../core/services/ai/groq-credentials';
import { LocalNotifications } from '../../../../core/services/notifications/local-notifications';
import { ReminderCoordinator } from '../../../../core/services/notifications/reminder-coordinator';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { frame, profile } from '../settings.fixture';
import { settingsRoutes } from '../settings.routes';
import { RETAINED_SETTINGS_AUTHORITY } from './retained-ports';
import { managementRoutes } from '../../../management/leptos/management.routes';
import { IngredientStore } from '../../../../core/stores/ingredient.store';
import { DishRepository } from '../../../../core/repositories/dish.repository';
import { UserProfileRepository } from '../../../../core/repositories/user-profile.repository';
import { ProfileRows } from '../../../../core/repositories/profile-rows';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
@Component({
  selector: 'app-retained-test-outlet',
  imports: [IonApp, IonRouterOutlet],
  templateUrl: './retained-outlet.html',
  styleUrl: './retained.scss',
})
class TestOutlet {}
@Component({
  selector: 'app-retained-test-origin',
  templateUrl: './retained-origin.html',
  styleUrl: './retained.scss',
})
class TestOrigin {}

async function waitFor<T>(read: () => T | false | null | undefined, what: string): Promise<T> {
  const end = performance.now() + 3000;
  while (performance.now() < end) {
    const result = read();
    if (result) return result;
    await frame();
  }
  throw Error('Settings route did not reach ' + what);
}
const an = { id: 'aaaaaaaaaaaaaaa', name: 'An', username: 'an' };
interface RoutedSettings {
  router: Router;
  navigate(path: string): Promise<void>;
  root: HTMLElement;
  element(selector: string): Promise<HTMLElement>;
  who: WritableSignal<AccountIdentity | null>;
  gen: WritableSignal<string | undefined>;
  row: WritableSignal<UserProfile | null>;
  db: Awaited<ReturnType<typeof createTestDatabase>> | null;
  profiles: Record<'updateProfile', jasmine.Spy>;
  account: Record<'listDeviceSessions' | 'revokeDeviceSession' | 'updateName', jasmine.Spy>;
  sync: Record<'refreshStatus' | 'sync', jasmine.Spy>;
  notices: Record<'requestPermission' | 'hasPermission', jasmine.Spy>;
  reminders: Record<'refresh', jasmine.Spy>;
  groq: Record<'configure', jasmine.Spy>;
  authority: jasmine.Spy;
}
async function app(
  enabled: boolean,
  platform: 'android' | 'web' = 'android',
  generation: string | undefined = 'g1',
  ionicOutlet = false,
  useSqlite = false,
): Promise<RoutedSettings> {
  spyOn(Capacitor, 'getPlatform').and.returnValue(platform);
  const who = signal<AccountIdentity | null>(an),
    gen = signal<string | undefined>(generation),
    row = signal<UserProfile | null>({ ...profile });
  const binding = (): string | null => (who() && gen() ? JSON.stringify([who()!.id, gen()]) : null);
  const authority = jasmine
    .createSpy('binding')
    .and.callFake(async () => ({ ownerId: who()?.id, generation: gen(), reason: '' }));
  const db = useSqlite ? await createTestDatabase() : null;
  const sqlRows = db ? new ProfileRows(db, null) : null;
  if (sqlRows) await sqlRows.insert(profile, new Date(2026, 10, 29));
  const account = {
    required: true,
    current: who,
    nativeGeneration: gen,
    dataBinding: binding,
    clear: jasmine.createSpy().and.resolveTo(),
    updateName: jasmine.createSpy().and.callFake(async (n: string) => who.set({ ...an, name: n })),
    listDeviceSessions: jasmine.createSpy().and.resolveTo([]),
    revokeDeviceSession: jasmine.createSpy().and.resolveTo(true),
  };
  const sync = {
    status: signal('saved'),
    reason: signal(''),
    lastSync: signal(null),
    workoutConflict: signal(null),
    refreshStatus: jasmine.createSpy().and.resolveTo(),
    sync: jasmine.createSpy().and.resolveTo(),
    resolveConflict: jasmine.createSpy().and.resolveTo(),
    resolveWorkoutConflict: jasmine.createSpy().and.resolveTo(),
  };
  const profiles = {
    profile: row,
    loadProfile: jasmine.createSpy().and.resolveTo(),
    updateProfile: jasmine.createSpy().and.callFake(async (p: Partial<UserProfile>) => {
      row.set({ ...row()!, ...p });
    }),
  };
  const groq = {
    supported: true,
    configured: signal(false),
    refresh: jasmine.createSpy().and.resolveTo(),
    configure: jasmine.createSpy().and.resolveTo(false),
    remove: jasmine.createSpy().and.resolveTo(),
  };
  const reminders = {
    workoutEnabled: signal(false),
    refresh: jasmine.createSpy().and.resolveTo(),
    setWorkoutEnabled: jasmine.createSpy(),
    clear: jasmine.createSpy().and.resolveTo(),
  };
  const notices = {
    requestPermission: jasmine.createSpy().and.resolveTo(true),
    hasPermission: jasmine.createSpy().and.resolveTo(true),
  };
  await TestBed.configureTestingModule({
    imports: [TestOutlet, TestOrigin],
    providers: [
      provideHttpClient(),
      provideIonicAngular({ animated: false }),
      { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
      provideLocationMocks(),
      provideRouter([
        { path: 'settings', children: settingsRoutes(enabled) },
        { path: 'tabs/management', children: managementRoutes(false) },
        { path: 'origin', component: TestOrigin },
        { path: 'account', component: TestOrigin },
      ]),
      ...(sqlRows
        ? [ProfileStore, { provide: UserProfileRepository, useValue: sqlRows }]
        : [{ provide: ProfileStore, useValue: profiles }]),
      { provide: DishRepository, useValue: { findDishesUsingIngredient: async () => [] } },
      {
        provide: IngredientStore,
        useValue: {
          ingredients: signal([
            {
              id: 'retained-i',
              name: 'Đậu thử',
              category: 'Khác',
              calories: 1,
              protein: 2,
              carbs: 3,
              fat: 4,
              fiber: 5,
            },
          ]),
          load: async () => undefined,
        },
      },
      { provide: AccountSession, useValue: account },
      { provide: RETAINED_SETTINGS_AUTHORITY, useValue: authority },
      { provide: AccountSync, useValue: sync },
      { provide: GroqCredentials, useValue: groq },
      { provide: ReminderCoordinator, useValue: reminders },
      { provide: LocalNotifications, useValue: notices },
      {
        provide: ACCOUNT_AUTH_PORT,
        useValue: {
          capability: async () => ({ supported: true }),
          identity: async () =>
            who() ? { identity: who(), generation: gen() } : { identity: null },
        },
      },
      {
        provide: ToastController,
        useValue: { create: async () => ({ present: async () => undefined }) },
      },
    ],
  }).compileComponents();
  let measuredRow = row;
  if (sqlRows) {
    const store = TestBed.inject(ProfileStore);
    await store.loadProfile(new Date(2026, 10, 29));
    measuredRow = store.profile;
    profiles.updateProfile = spyOn(store, 'updateProfile').and.callThrough();
  }
  const router = TestBed.inject(Router);
  router.setUpLocationChangeListener();
  const h = ionicOutlet ? TestBed.createComponent(TestOutlet) : undefined;
  h?.detectChanges();
  let settled = '';
  if (h) {
    const outlet = h.debugElement.query(By.directive(IonRouterOutlet))
      .componentInstance as IonRouterOutlet;
    outlet.stackWillChange.subscribe(() => {
      settled = '';
    });
    outlet.stackDidChange.subscribe((event) => {
      settled = event.enteringView.url;
    });
  }
  const harness = h ? undefined : await RouterTestingHarness.create('/origin');
  const root = (h?.nativeElement ?? harness!.fixture.nativeElement) as HTMLElement;
  const detect = (): void => {
    if (h) h.detectChanges();
    else harness!.detectChanges();
  };
  const navigate = async (path: string): Promise<void> => {
    if (h) {
      await router.navigateByUrl(path);
      detect();
      await waitFor(() => settled === router.url, 'Ionic commit of ' + path);
    } else await harness!.navigateByUrl(path);
  };
  async function element(selector: string): Promise<HTMLElement> {
    return waitFor(() => {
      detect();
      if (h && settled !== router.url) return undefined;
      const current = router.url.split(/[?#]/u, 1)[0],
        kind = current.split('/')[2];
      const group =
        current === '/settings'
          ? 'app-leptos-settings,app-settings'
          : current.startsWith('/settings/')
            ? '[data-settings-editor="' + kind + '"]'
            : current.startsWith('/tabs/management/ingredient/')
              ? 'app-leptos-ingredient-edit,app-ingredient-edit'
              : null;
      return Array.from(root.querySelectorAll<HTMLElement>(selector))
        .filter((el) => !el.closest('[hidden],.ion-page-hidden') && (!group || el.closest(group)))
        .at(-1);
    }, selector);
  }
  if (h) {
    await navigate('/tabs/management/ingredient/edit/retained-i');
    await waitFor(() => {
      detect();
      return root.querySelector<HTMLInputElement>('#ingr-field-name')?.value === 'Đậu thử';
    }, 'the original Management ingredient');
  }
  return {
    router,
    navigate,
    root,
    element,
    who,
    gen,
    row: measuredRow,
    db,
    profiles,
    account,
    sync,
    notices,
    authority,
    reminders,
    groq,
  };
}
describe('Ionic Settings route handoff', () => {
  it('opens the returning Rust home and editor, publishes the saved profile once and returns to the correct URL', async () => {
    const ctx = await app(true);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    const item = await ctx.element('ion-item[href="/settings/body"]');
    item.click();
    const height = (await ctx.element('#body-field-height')) as HTMLInputElement;
    expect(ctx.router.url).toBe('/settings/body');
    expect(ctx.root.querySelector('[data-settings-editor=body]')).not.toBeNull();
    height.value = '181';
    height.dispatchEvent(new Event('input', { bubbles: true }));
    await frame();
    (await ctx.element('ion-footer ion-button')).click();
    await waitFor(() => ctx.router.url === '/settings', 'saved back navigation');
    await ctx.element('[data-standalone-settings=home]');
    expect(ctx.profiles.updateProfile).toHaveBeenCalledTimes(1);
    expect(ctx.row()?.height_cm).toBe(181);
    expect(ctx.root.textContent).toContain('181 cm');
    (await ctx.element('ion-item[href="/settings/body"]')).click();
    const save = (await ctx.element('ion-footer ion-button')) as HTMLIonButtonElement;
    expect(save.disabled).toBeFalse();
  });
  it('keeps the current Angular-backed route when the standalone gate is off', async () => {
    const ctx = await app(false);
    await ctx.navigate('/settings');
    await ctx.element('app-leptos-settings ion-toggle');
    expect(ctx.root.querySelector('[data-standalone-settings]')).toBeNull();
  });
});

describe('Returning Settings with an Ionic stack', () => {
  afterEach(teardownTestDatabase);
  for (const enabled of [false, true]) {
    it(
      'restores the Management editor after Settings and a body save, using ' +
        (enabled ? 'the standalone panel' : 'the original route'),
      async () => {
        const ctx = await app(enabled, 'android', 'g1', true, true);
        const origin = '/tabs/management/ingredient/edit/retained-i';
        await waitFor(() => ctx.router.url === origin, 'Management editor');
        expect(((await ctx.element('#ingr-field-name')) as HTMLInputElement).value).toBe('Đậu thử');
        await ctx.navigate('/settings');
        await ctx.element('ion-item[href="/settings/body"]');
        expect(!!ctx.root.querySelector('app-retained-settings')).toBe(enabled);
        (await ctx.element('ion-item[href="/settings/body"]')).click();
        const h = (await ctx.element('#body-field-height')) as HTMLInputElement;
        h.value = '179';
        h.dispatchEvent(new Event('input', { bubbles: true }));
        await frame();
        (await ctx.element('ion-footer ion-button')).click();
        await waitFor(() => ctx.router.url === '/settings', 'Ionic save return');
        expect(ctx.profiles.updateProfile).toHaveBeenCalledTimes(1);
        expect(ctx.row()?.height_cm).toBe(179);
        expect(
          await ctx.db!.getOne(
            'SELECT height_cm,weight_kg,target_protein,protein_target_mode FROM user_profile',
          ),
        ).toEqual({
          height_cm: 179,
          weight_kg: 61.5,
          target_protein: 100,
          protein_target_mode: 'manual',
        });
        expect(await ctx.db!.getOne('SELECT count(*) AS n FROM user_profile')).toEqual({ n: 1 });
        await ctx.element('ion-item[href="/settings/body"]');
        expect(ctx.sync.refreshStatus.calls.count()).toBeGreaterThan(0);
        (await ctx.element('app-leptos-settings ion-back-button')).click();
        await waitFor(() => ctx.router.url === origin, 'return to the exact Management editor');
        expect(((await ctx.element('#ingr-field-name')) as HTMLInputElement).value).toBe('Đậu thử');
      },
      12000,
    );
  }
  it('publishes an already-started save for its owner after Back without moving the user again', async () => {
    const ctx = await app(true);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    (await ctx.element('ion-item[href="/settings/body"]')).click();
    const h = (await ctx.element('#body-field-height')) as HTMLInputElement;
    let started!: () => void, finish!: () => void;
    const entered = new Promise<void>((r) => (started = r)),
      delay = new Promise<void>((r) => (finish = r));
    ctx.profiles.updateProfile.and.callFake(async (p: Partial<UserProfile>) => {
      started();
      await delay;
      ctx.row.set({ ...profile, ...p });
    });
    h.value = '183';
    h.dispatchEvent(new Event('input', { bubbles: true }));
    await frame();
    (await ctx.element('ion-footer ion-button')).click();
    await entered;
    (await ctx.element('app-leptos-settings-editor ion-back-button')).click();
    await waitFor(() => ctx.router.url === '/settings', 'Back during native write');
    finish();
    await waitFor(() => ctx.row()?.height_cm === 183, 'confirmed row');
    await frame();
    expect(ctx.router.url).toBe('/settings');
    expect(ctx.profiles.updateProfile).toHaveBeenCalledTimes(1);
    await ctx.element('[data-standalone-settings=home]');
    expect(ctx.root.textContent).toContain('183 cm');
  });
  it('routes web and an older Android session without a native generation through the old view', async () => {
    const ctx = await app(true, 'web');
    await ctx.navigate('/settings');
    await ctx.element('app-leptos-settings ion-toggle');
    expect(ctx.root.querySelector('[data-standalone-settings]')).toBeNull();
    await ctx.navigate('/origin');
    ctx.gen.set(undefined);
    (Capacitor.getPlatform as jasmine.Spy).and.returnValue('android');
    await ctx.navigate('/settings');
    await ctx.element('app-leptos-settings ion-toggle');
    expect(ctx.root.querySelector('[data-standalone-settings]')).toBeNull();
  });
  it('keeps a departing generation from opening, writing or redirecting on a stale permission response', async () => {
    const ctx = await app(true);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    let started!: () => void, finish!: (v: boolean) => void;
    const entered = new Promise<void>((r) => (started = r));
    ctx.notices.requestPermission.and.callFake(() => {
      started();
      return new Promise<boolean>((r) => (finish = r));
    });
    const t = (await ctx.element('ion-toggle:nth-of-type(1)')) as HTMLIonToggleElement;
    const toggle =
      Array.from(ctx.root.querySelectorAll('ion-toggle')).find((e) =>
        e.textContent?.includes('Bữa trưa'),
      ) ?? t;
    toggle.dispatchEvent(
      new CustomEvent('ionChange', { detail: { checked: true }, bubbles: true }),
    );
    await entered;
    ctx.gen.set('g2');
    ctx.who.set({ id: 'bbbbbbbbbbbbbbb', username: 'binh', name: 'Bình' });
    ctx.row.set({ ...profile, height_cm: 171 });
    await waitFor(() => ctx.root.textContent?.includes('Bình'), 'replacement owner');
    finish(true);
    await frame();
    expect(ctx.profiles.updateProfile).not.toHaveBeenCalled();
    expect(ctx.reminders.refresh).not.toHaveBeenCalled();
    expect(ctx.router.url).toBe('/settings');
  });
});

describe('Retained Settings native authority', () => {
  it('blocks an old name submission in the same owner after a new native generation arrives', async () => {
    const ctx = await app(true);
    await ctx.navigate('/settings/name');
    const field = (await ctx.element('#settings-full-name')) as HTMLInputElement;
    field.value = 'Tên từ phiên cũ';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await frame();
    let start!: () => void, reply!: () => void;
    const entered = new Promise<void>((r) => (start = r)),
      pause = new Promise<void>((r) => (reply = r));
    spyOn(TestBed.inject(ACCOUNT_AUTH_PORT), 'identity').and.callFake(async () => {
      start();
      await pause;
      return { identity: an, generation: 'g1' };
    });
    (await ctx.element('ion-footer ion-button')).click();
    await entered;
    ctx.gen.set('g2');
    ctx.who.set({ ...an, name: 'Tên mới' });
    ctx.row.set({ ...profile });
    await waitFor(
      () => ctx.root.querySelector<HTMLInputElement>('#settings-full-name')?.value === 'Tên mới',
      'new generation form',
    );
    reply();
    await frame();
    await frame();
    expect(ctx.account.updateName).not.toHaveBeenCalled();
    expect(ctx.router.url).toBe('/settings/name');
    expect(((await ctx.element('#settings-full-name')) as HTMLInputElement).value).toBe('Tên mới');
  });
  it('uses the attached profile and reminder services once after granting permission and skips the change after a refusal', async () => {
    const ctx = await app(true);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    const change = (): void => {
      const t = Array.from(ctx.root.querySelectorAll('ion-toggle')).find((e) =>
        e.textContent?.includes('Bữa trưa'),
      )!;
      t.checked = true;
      t.dispatchEvent(new CustomEvent('ionChange', { detail: { checked: true }, bubbles: true }));
      expect(t.checked).toBeFalse();
    };
    ctx.notices.requestPermission.and.resolveTo(false);
    change();
    await frame();
    await frame();
    expect(ctx.profiles.updateProfile).not.toHaveBeenCalled();
    expect(ctx.reminders.refresh).not.toHaveBeenCalled();
    ctx.notices.requestPermission.and.resolveTo(true);
    change();
    await waitFor(() => ctx.reminders.refresh.calls.count() === 1, 'the same reminder queue');
    expect(ctx.profiles.updateProfile).toHaveBeenCalledOnceWith({ notif_lunch: 1 });
    expect(ctx.reminders.refresh).toHaveBeenCalledOnceWith(true, jasmine.any(Function));
    expect(ctx.row()?.notif_lunch).toBe(1);
  });
});

describe('A Settings editor kept in the Ionic navigation stack', () => {
  for (const gate of [false, true]) {
    it(
      'preserves a body draft after pushing and popping a different route, with standalone ' + gate,
      async () => {
        const ctx = await app(gate, 'android', 'g1', true);
        await ctx.navigate('/settings');
        await ctx.element('ion-item[href="/settings/body"]');
        await ctx.navigate('/settings/body');
        const input = (await ctx.element('#body-field-height')) as HTMLInputElement;
        input.value = '177';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await frame();
        await ctx.navigate('/settings/goals');
        await ctx.element('[data-settings-editor=goals]');
        (await ctx.element('[data-settings-editor=goals] ion-back-button')).click();
        await waitFor(() => ctx.router.url === '/settings/body', 'original body editor in stack');
        expect(((await ctx.element('#body-field-height')) as HTMLInputElement).value).toBe('177');
        expect(ctx.profiles.updateProfile).not.toHaveBeenCalled();
      },
      12000,
    );
  }
});

describe('Retained Settings service ownership', () => {
  it('forwards sync, device and Groq actions to the same Angular services and keeps a cancelled revoke inert', async () => {
    const ctx = await app(true);
    const stamp = '2026-11-29T06:00:00Z';
    ctx.account.listDeviceSessions.and.resolveTo([
      { id: 'remote123456', label: 'Máy B', createdAt: stamp, expiresAt: stamp, current: false },
    ]);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    const click = async (q: string, label: string): Promise<void> => {
      const btn = await waitFor(
        () =>
          Array.from(ctx.root.querySelectorAll<HTMLElement>(q)).find(
            (el) => el.textContent?.trim() === label,
          ),
        label,
      );
      btn.click();
      await frame();
      await frame();
    };
    await click('ion-item', 'Đồng bộ ngay');
    expect(ctx.sync.sync).toHaveBeenCalledTimes(1);
    await click('ion-button', 'Xem thiết bị đăng nhập');
    await click('ion-button', 'Thu hồi');
    await click('.dialog-actions button', 'Hủy');
    expect(ctx.account.listDeviceSessions).toHaveBeenCalledTimes(1);
    expect(ctx.account.revokeDeviceSession).not.toHaveBeenCalled();
    await click('ion-button', 'Thu hồi');
    await click('.dialog-actions button', 'Thu hồi');
    expect(ctx.account.revokeDeviceSession).toHaveBeenCalledOnceWith('remote123456');
    await click('ion-button', 'Nhập khóa');
    expect(ctx.groq.configure).toHaveBeenCalledTimes(1);
    expect(ctx.root.textContent).not.toContain('Đã lưu khóa Groq.');
    expect(ctx.sync.refreshStatus).toHaveBeenCalledTimes(1);
    expect(ctx.notices.hasPermission).toHaveBeenCalledTimes(1);
  });
});

describe('Retained reminder after an acknowledged save', () => {
  for (const change of [
    'same',
    'rotate while queued',
    'revoke while queued',
    'expired while queued',
  ]) {
    it('revalidates the actor at the alarm boundary after Back: ' + change, async () => {
      const ctx = await app(true);
      await ctx.navigate('/settings');
      await ctx.element('[data-standalone-settings=home]');
      let startWrite!: () => void,
        commit!: () => void,
        startQueue!: () => void,
        runQueue!: () => void;
      const started = new Promise<void>((r) => (startWrite = r)),
        write = new Promise<void>((r) => (commit = r));
      const queued = new Promise<void>((r) => (startQueue = r)),
        wait = new Promise<void>((r) => (runQueue = r));
      const accepted: string[] = [];
      ctx.profiles.updateProfile.and.callFake(async (p: Partial<UserProfile>) => {
        startWrite();
        await write;
        ctx.row.set({ ...profile, ...p });
      });
      ctx.reminders.refresh.and.callFake(
        async (granted: boolean, stillOwner: () => Promise<boolean>) => {
          expect(granted).toBeTrue();
          startQueue();
          await wait;
          if (await stillOwner()) accepted.push(ctx.gen()!);
        },
      );
      const control = Array.from(ctx.root.querySelectorAll('ion-toggle')).find((e) =>
        e.textContent?.includes('Bữa trưa'),
      )!;
      control.dispatchEvent(
        new CustomEvent('ionChange', { detail: { checked: true }, bubbles: true }),
      );
      await started;
      (await ctx.element('app-leptos-settings ion-back-button')).click();
      await waitFor(() => ctx.router.url === '/origin', 'the preceding route');
      commit();
      await queued;
      if (change === 'rotate while queued') ctx.gen.set('new-generation');
      if (change === 'revoke while queued' || change === 'expired while queued')
        ctx.authority.and.resolveTo({
          ownerId: an.id,
          generation: 'g1',
          reason: change === 'revoke while queued' ? 'session_revoked' : 'session_expired',
        });
      runQueue();
      await frame();
      await frame();
      expect(accepted).toEqual(
        change === 'same' || change === 'expired while queued' ? ['g1'] : [],
      );
      expect(ctx.reminders.refresh.calls.count()).toBe(1);
      expect(ctx.profiles.updateProfile.calls.count()).toBe(1);
    });
  }
  it('suppresses a cached home permission answer after a trip to its editor and back', async () => {
    const ctx = await app(true, 'android', 'g1', true);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    let start!: () => void, finish!: (grant: boolean) => void;
    const opened = new Promise<void>((r) => (start = r));
    ctx.notices.requestPermission.and.callFake(() => {
      start();
      return new Promise<boolean>((r) => (finish = r));
    });
    const control = Array.from(ctx.root.querySelectorAll('ion-toggle')).find((e) =>
      e.textContent?.includes('Bữa trưa'),
    )!;
    control.dispatchEvent(
      new CustomEvent('ionChange', { detail: { checked: true }, bubbles: true }),
    );
    await opened;
    (await ctx.element('ion-item[href="/settings/body"]')).click();
    await ctx.element('#body-field-height');
    (await ctx.element('[data-settings-editor=body] ion-back-button')).click();
    await waitFor(() => ctx.router.url === '/settings', 'cached home');
    finish(true);
    await frame();
    await frame();
    expect(ctx.profiles.updateProfile).not.toHaveBeenCalled();
    expect(ctx.reminders.refresh).not.toHaveBeenCalled();
  }, 12000);
});

describe('A pending write belongs to the original Ionic visit', () => {
  it('keeps the save button locked on reentry, then repaints the acknowledged row without a second write or pop', async () => {
    const ctx = await app(true, 'android', 'g1', true);
    await ctx.navigate('/settings');
    await ctx.element('[data-standalone-settings=home]');
    await ctx.navigate('/settings/body');
    const input = (await ctx.element('#body-field-height')) as HTMLInputElement;
    let start!: () => void, commit!: () => void;
    const began = new Promise<void>((r) => (start = r)),
      delay = new Promise<void>((r) => (commit = r));
    ctx.profiles.updateProfile.and.callFake(async (p: Partial<UserProfile>) => {
      start();
      await delay;
      ctx.row.set({ ...profile, ...p });
    });
    input.value = '185';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await frame();
    (await ctx.element('ion-footer ion-button')).click();
    await began;
    await ctx.navigate('/settings/goals');
    (await ctx.element('[data-settings-editor=goals] ion-back-button')).click();
    await waitFor(() => ctx.router.url === '/settings/body', 'return during commit');
    const locked = (await ctx.element(
      '[data-settings-editor=body] ion-footer ion-button',
    )) as HTMLIonButtonElement;
    expect(locked.disabled).toBeTrue();
    locked.click();
    expect(ctx.profiles.updateProfile.calls.count()).toBe(1);
    commit();
    await waitFor(() => ctx.row()?.height_cm === 185, 'stored updated height');
    await waitFor(
      () =>
        Array.from(
          ctx.root.querySelectorAll<HTMLIonButtonElement>(
            '[data-settings-editor=body] ion-footer ion-button',
          ),
        ).some((e) => !e.closest('.ion-page-hidden') && !e.disabled),
      'new unlocked visit',
    );
    expect(ctx.router.url).toBe('/settings/body');
    expect(((await ctx.element('#body-field-height')) as HTMLInputElement).value).toBe('185');
    expect(ctx.profiles.updateProfile.calls.count()).toBe(1);
  }, 12000);
});
