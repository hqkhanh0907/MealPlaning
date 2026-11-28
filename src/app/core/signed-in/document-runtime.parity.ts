import { fakeAsync, tick } from '@angular/core/testing';
import { loadLeptosModule } from '../leptos-module';
import {
  acquireSignedInDocument,
  type SignedInHost,
  type SignedInPolicy,
} from './document-runtime';

describe('signed-in document lifecycle with the Rust policy', () => {
  let create: () => SignedInPolicy;
  beforeAll(async () => {
    const module = await loadLeptosModule();
    if (!('createSignedInRuntime' in module) || typeof module.createSignedInRuntime !== 'function')
      throw Error('Missing signed-in Rust runtime');
    create = module.createSignedInRuntime as () => SignedInPolicy;
  });
  function host(binding: () => string | null, events: string[]): SignedInHost {
    const note = (action: string): void => {
      events.push(action);
    };
    return {
      binding,
      reminders: () => note('reminders'),
      day: (_now, date) => note('day ' + date),
      status: () => note('status'),
      splash: () => note('splash'),
      statusBar: () => note('style'),
      network: { start: async () => note('network start'), stop: async () => note('network stop') },
      cleanAi: () => note('clean AI'),
      seed: () => note('seed'),
    };
  }
  it('runs startup once, votes on the local date and polls only while visible', fakeAsync(() => {
    const hidden = spyOnProperty(document, 'hidden', 'get').and.returnValue(false);
    const events: string[] = [];
    const h = host(() => 'A1', events);
    const runtime = acquireSignedInDocument(document, 'A1', h, create);
    try {
      runtime.databaseReady();
      runtime.databaseReady();
      tick(500);
      runtime.start();
      runtime.start();
      const d = events[1];
      expect(d).toMatch(/^day \d{4}-\d\d-\d\d$/);
      expect(events).toEqual([
        'reminders',
        d,
        'status',
        'splash',
        'style',
        'network start',
        'clean AI',
      ]);
      tick(2499);
      expect(events).not.toContain('seed');
      tick(1);
      expect(events.at(-1)).toBe('seed');
      hidden.and.returnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      const count = events.length;
      tick(5000);
      expect(events.length).toBe(count);
      hidden.and.returnValue(false);
      window.dispatchEvent(new Event('pageshow'));
      expect(events.slice(count)).toEqual(['reminders', d, 'status']);
      tick(5000);
      expect(events.slice(count + 3)).toEqual(['status']);
      runtime.dispose();
      expect(events.at(-1)).toBe('network stop');
      const end = events.length;
      tick(60000);
      window.dispatchEvent(new Event('pageshow'));
      expect(events.length).toBe(end);
    } finally {
      runtime.dispose();
    }
  }));
  it('hands the same session to a new host without replaying seed, cleanup, or creating duplicate listeners', fakeAsync(() => {
    spyOnProperty(document, 'hidden', 'get').and.returnValue(false);
    const first: string[] = [],
      next: string[] = [];
    const a = host(() => 'same', first),
      b = host(() => 'same', next);
    b.network = a.network;
    const old = acquireSignedInDocument(document, 'same', a, create);
    old.databaseReady();
    old.start();
    const current = acquireSignedInDocument(document, 'same', b, create);
    try {
      old.dispose();
      current.databaseReady();
      current.start();
      tick(3000);
      expect(next).toEqual(['seed']);
      expect(first).not.toContain('seed');
      window.dispatchEvent(new Event('pageshow'));
      expect(next.at(-1)).toBe('status');
      expect(next.filter((x) => x === 'reminders').length).toBe(1);
      expect(first.filter((x) => x === 'network start').length).toBe(1);
    } finally {
      current.dispose();
    }
  }));
  it('cancels abandoned bootstrap and ignores a timer from a replaced sign-in', fakeAsync(() => {
    let key = 'one';
    const events: string[] = [];
    const h = host(() => key, events);
    const old = acquireSignedInDocument(document, 'one', h, create);
    old.databaseReady();
    key = 'two';
    tick(3000);
    expect(events).toEqual([]);
    const fresh = acquireSignedInDocument(document, 'two', h, create);
    fresh.databaseReady();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    tick(3000);
    expect(events).toEqual([]);
    old.dispose();
    fresh.dispose();
  }));
  it('stops the current dispatch if a foreground effect replaces the session', fakeAsync(() => {
    spyOnProperty(document, 'hidden', 'get').and.returnValue(false);
    let binding = 'one';
    const events: string[] = [];
    const h = host(() => binding, events);
    h.reminders = () => {
      events.push('reminders');
      binding = 'two';
    };
    const active = acquireSignedInDocument(document, 'one', h, create);
    active.databaseReady();
    active.start();
    tick(10000);
    expect(events).toEqual(['reminders']);
    active.dispose();
  }));
  it('retains a live document across pagehide with bfcache', fakeAsync(() => {
    spyOnProperty(document, 'hidden', 'get').and.returnValue(false);
    const events: string[] = [],
      h = host(() => 'one', events);
    const current = acquireSignedInDocument(document, 'one', h, create);
    try {
      current.databaseReady();
      current.start();
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      tick(3000);
      expect(events).toContain('seed');
      expect(events).not.toContain('network stop');
    } finally {
      current.dispose();
    }
  }));
});
