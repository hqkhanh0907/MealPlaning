import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { AccountSession } from '../../../../core/account/account-session';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { LocalDay } from '../../../../core/stores/local-day';
import { ProfileStore } from '../../../../core/stores/profile.store';
import { loadSettingsPage } from '../settings-renderer';
import { frame, profile } from '../settings.fixture';
import { mountSettingsEditorPanel } from './editor-panel';

interface EditorModule {
  openStandaloneSettingsEditor(
    root: HTMLElement,
    kind: string,
    initial: string,
    owner: string,
    generation: string,
    port: (op: string, value?: unknown) => unknown,
  ): {
    update(input: string): void;
    free(): void;
  };
}

describe('Settings profile save during Back', () => {
  it('publishes the stored row to the account after the editor closes and does not navigate twice', async () => {
    const owner = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
    const saved = { ...profile, height_cm: 180 };
    let showEditor = true;
    let start!: () => void;
    let finish!: (value: typeof profile) => void;
    const started = new Promise<void>((resolve) => (start = resolve));
    const pending = new Promise<typeof profile>((resolve) => (finish = resolve));
    const root = document.createElement('main');
    document.body.append(root);
    const profileSaved = jasmine.createSpy('publish saved profile');
    const back = jasmine.createSpy('go back');
    const panel = await mountSettingsEditorPanel(
      root,
      'body',
      { profile, today: '2026-11-28', name: owner.name },
      { ownerId: owner.id, generation: 'one', isCurrent: () => showEditor },
      {
        identity: async () => ({ identity: owner, generation: 'one' }),
        read: async () => profile,
        update: () => {
          start();
          return pending;
        },
        rename: async () => owner,
      },
      { profileSaved, renamed: () => undefined, back, navigate: () => undefined },
    );
    try {
      await frame();
      const height = root.querySelector<HTMLInputElement>('#body-field-height')!;
      height.value = '180';
      height.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
      root.querySelector<HTMLElement>('ion-footer ion-button')!.click();
      await started;
      expect(panel.back()).toBeTrue();
      showEditor = false;
      panel.dispose();
      finish(saved);
      await frame();
      expect(profileSaved).toHaveBeenCalledOnceWith(saved);
      expect(back).toHaveBeenCalledTimes(1);
    } finally {
      finish(saved);
      panel.dispose();
      root.remove();
    }
  });
});
function controls(root: HTMLElement) {
  const clean = (s: string | null) => s?.replace(/\s+/gu, ' ').trim();
  return {
    title: clean(root.querySelector('ion-title')?.textContent ?? null),
    back: root.querySelector('ion-back-button')?.getAttribute('aria-label'),
    labels: Array.from(
      root.querySelectorAll('.input-label,legend,.field-error,.preview-value,summary,.form-hint'),
      (e) => clean(e.textContent),
    ),
    inputs: Array.from(root.querySelectorAll('input'), (i) => [
      i.id,
      i.value,
      i.type,
      i.getAttribute('aria-invalid'),
    ]),
    save: Array.from(root.querySelectorAll<HTMLIonButtonElement>('ion-footer ion-button'), (b) => [
      clean(b.textContent),
      b.disabled,
    ]),
  };
}

for (const kind of ['name', 'body', 'goals', 'activity'] as const) {
  describe('standalone ' + kind + ' Settings editor', () => {
    it('preserves the shipped editor fields and commits the same payload before navigation', async () => {
      const module = (await loadLeptosModule()) as unknown as EditorModule;
      expect(typeof module.openStandaloneSettingsEditor).toBe('function');
      const previous = await loadSettingsPage(kind);
      const today = '2026-11-28',
        owner = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
      const data = signal({ ...profile });
      const oldCalls: unknown[] = [],
        newCalls: unknown[] = [];
      await TestBed.configureTestingModule({
        imports: [previous],
        providers: [
          provideRouter([]),
          provideIonicAngular({ animated: false }),
          { provide: ActivatedRoute, useValue: { snapshot: { routeConfig: { path: kind } } } },
          {
            provide: ProfileStore,
            useValue: {
              profile: data,
              updateProfile: async (p: unknown) => {
                oldCalls.push(['profile', p]);
              },
            },
          },
          {
            provide: AccountSession,
            useValue: {
              current: () => owner,
              updateName: async (n: string) => {
                oldCalls.push(['rename', n]);
              },
            },
          },
        ],
      }).compileComponents();
      spyOn(TestBed.inject(Location), 'back').and.callFake(() => {
        oldCalls.push(['back']);
      });
      spyOn(TestBed.inject(Router), 'navigateByUrl').and.callFake(async (path) => {
        oldCalls.push(['navigate', path]);
        return true;
      });
      TestBed.inject(LocalDay).iso.set(today);
      const old = TestBed.createComponent(previous);
      const host = document.createElement('app-leptos-settings-editor');
      host.className = 'ion-page';
      document.body.append(host);
      const h = module.openStandaloneSettingsEditor(
        host,
        kind,
        JSON.stringify({ today, profile: data(), name: owner.name }),
        owner.id,
        'one',
        (op, v) => {
          if (op === 'identity') return { identity: owner, generation: 'one' };
          if (op === 'profile' || op === 'rename' || op === 'navigate') {
            newCalls.push([op, v]);
            return true;
          }
          if (op === 'back') {
            newCalls.push(['back']);
            return;
          }
          throw Error(op);
        },
      );
      const roots: HTMLElement[] = [old.nativeElement, host];
      const settle = async () => {
        old.detectChanges();
        await frame();
        await frame();
      };
      try {
        await settle();
        expect(controls(host)).toEqual(controls(old.nativeElement));
        for (const r of roots) {
          if (kind === 'activity') {
            r.querySelector('ion-radio-group')!.dispatchEvent(
              new CustomEvent('ionChange', { bubbles: true, detail: { value: 1.725 } }),
            );
          } else {
            const [selector, value] = {
              name: ['#settings-full-name', '  Lan  '],
              body: ['#body-field-height', '177.5'],
              goals: ['#goals-field-calo', '1975'],
            }[kind];
            const el = r.querySelector<HTMLInputElement>(selector)!;
            el.value = value;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
        await settle();
        expect(controls(host)).toEqual(controls(old.nativeElement));
        roots.forEach((r) => r.querySelector<HTMLElement>('ion-footer ion-button')!.click());
        await settle();
        expect(newCalls).toEqual(oldCalls);
        expect(newCalls.length).toBeGreaterThan(0);
      } finally {
        h.free();
        old.destroy();
        host.remove();
      }
    });
  });
}
