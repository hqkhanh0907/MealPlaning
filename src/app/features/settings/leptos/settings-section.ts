import {
  afterNextRender,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { registerControls } from './settings-controls';
export { registerControls } from './settings-controls';
import { loadRenderer, type SettingsAction, type Handle } from './settings-renderer';

@Directive({ selector: '[appSettingsSection]' })
export class SettingsSection {
  readonly appSettingsSection = input.required<'account' | 'preferences' | 'devices'>();
  readonly snapshot = input.required<string>();
  readonly action = output<SettingsAction>();
  private readonly handle = signal<Handle | null>(null);
  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement,
      destroy = inject(DestroyRef);
    afterNextRender(async () => {
      const renderer = await loadRenderer();
      if (destroy.destroyed) return;
      registerControls();
      this.handle.set(
        renderer.mountSettings(host, this.appSettingsSection(), this.snapshot(), (a) =>
          this.action.emit(a),
        ),
      );
      host.dataset['settingsRenderer'] = this.appSettingsSection();
    });
    effect(() => this.handle()?.update(this.snapshot()));
    destroy.onDestroy(() => this.handle()?.free());
  }
}
