import { ApplicationInitStatus, signal } from '@angular/core';
import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { App } from '../../app';
import { AccountSession } from '../account/account-session';
import { AccountSync } from '../account/account-sync';
import { loadLeptosModule } from '../leptos-module';
import { CameraCapture } from '../services/camera/camera-capture';
import { Database } from '../services/database/database';
import { provideDatabaseService } from '../services/database/database.provider';
import { ReminderCoordinator } from '../services/notifications/reminder-coordinator';
import { SeedLoader } from '../services/seed/seed-loader';
import { NetworkStore } from '../stores/network.store';
import { ProfileStore } from '../stores/profile.store';
import { AngularSignedInRuntime } from './angular-runtime';

describe('Android signed-in startup through DatabaseProvider and App', () => {
  beforeAll(async () => {
    await loadLeptosModule();
  });
  it('owns seed from database readiness and foreground work from the first Angular render', fakeAsync(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const hidden = spyOnProperty(document, 'hidden', 'get').and.returnValue(false);
    const events: string[] = [];
    const log = (name: string): Promise<void> => {
      events.push(name);
      return Promise.resolve();
    };
    const db = {
      initialize: () => log('database'),
      execute: jasmine.createSpy('cleanup').and.resolveTo(),
    };
    const network = { start: () => log('network'), stop: () => log('stop') };
    const identity = { id: 'local-a', name: 'An', username: 'an' };
    const seed = jasmine.createSpy('seed').and.resolveTo({ ingredients: 0, dishes: 0 });
    const refresh = jasmine.createSpy('profile refresh').and.resolveTo();
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideDatabaseService(),
        { provide: Database, useValue: db },
        {
          provide: AccountSession,
          useValue: {
            current: signal(identity),
            dataBinding: () => identity.id + '-one',
            required: true,
            restore: () => log('restore'),
          },
        },
        {
          provide: AccountSync,
          useValue: {
            initialize: () => log('initialize sync'),
            refreshStatus: () => log('status'),
          },
        },
        { provide: CameraCapture, useValue: { listenForRestore: () => log('listen photo') } },
        {
          provide: ProfileStore,
          useValue: {
            loadProfile: () => log('load profile'),
            profile: signal({ id: 'profile' }),
            refreshTargets: refresh,
          },
        },
        { provide: SeedLoader, useValue: { run: seed } },
        { provide: NetworkStore, useValue: network },
        { provide: ReminderCoordinator, useValue: { refresh: () => log('reminders') } },
      ],
    }).overrideComponent(App, { set: { imports: [], template: '' } });
    const initialized = TestBed.inject(ApplicationInitStatus);
    flushMicrotasks();
    expect(initialized.done).toBeTrue();
    expect(events).toEqual([
      'listen photo',
      'restore',
      'database',
      'load profile',
      'initialize sync',
    ]);
    tick(900);
    const runtime = TestBed.inject(AngularSignedInRuntime);
    spyOn(runtime.host, 'splash').and.callFake(() => {
      events.push('splash');
    });
    spyOn(runtime.host, 'statusBar').and.callFake(() => {
      events.push('style');
    });
    const app = TestBed.createComponent(App);
    try {
      app.detectChanges();
      TestBed.tick();
      expect(events.slice(5)).toEqual(['reminders', 'status', 'splash', 'style', 'network']);
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(db.execute).toHaveBeenCalledOnceWith(
        "DELETE FROM ai_chat_log WHERE created_at < datetime('now', '-' || ? || ' days')",
        [30],
      );
      tick(2099);
      expect(seed).not.toHaveBeenCalled();
      tick(1);
      expect(seed).toHaveBeenCalledOnceWith({ retryUnconfirmed: true });
      hidden.and.returnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      tick(5000);
      expect(events.filter((e) => e === 'status').length).toBe(1);
      hidden.and.returnValue(false);
      window.dispatchEvent(new Event('pageshow'));
      tick(5000);
      expect(events.filter((e) => e === 'status').length).toBe(3);
      expect(refresh).toHaveBeenCalledTimes(2);
      expect(events.filter((e) => e === 'reminders').length).toBe(2);
    } finally {
      app.destroy();
    }
    const end = events.length;
    window.dispatchEvent(new Event('pageshow'));
    tick(65000);
    expect(events.length).toBe(end);
    expect(events.at(-1)).toBe('stop');
  }));
});
