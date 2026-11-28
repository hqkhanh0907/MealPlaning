import { inject } from '@angular/core';
import type { CanMatchFn, Routes } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../../../core/account/account-session';
import { loadLeptosModule } from '../../../core/leptos-module';
import { loadSettingsPage, type SettingsKind } from './settings-renderer';
import { standaloneSettingsEnabled } from './standalone/enabled';
import { supportsSettingsHome } from './standalone/home';

const paths: readonly (readonly [string, SettingsKind])[] = [
  ['', 'home'],
  ['body', 'body'],
  ['name', 'name'],
  ['goals', 'goals'],
  ['activity', 'activity'],
];
const canRetain: CanMatchFn = async () => {
  if (Capacitor.getPlatform() !== 'android') return false;
  const session = inject(AccountSession);
  if (!session.required || !session.current() || !session.nativeGeneration()) return false;
  const module = await loadLeptosModule().catch(() => null);
  return (
    !!session.current() &&
    !!session.nativeGeneration() &&
    !!module &&
    supportsSettingsHome(module) &&
    'openStandaloneSettingsEditor' in module &&
    typeof module.openStandaloneSettingsEditor === 'function'
  );
};
export function settingsRoutes(enabled = standaloneSettingsEnabled): Routes {
  const original: Routes = paths.map(([path, kind]) => ({
    path,
    loadComponent: () => loadSettingsPage(kind),
  }));
  if (!enabled) return original;
  return [
    ...paths.map(([path, kind]) => ({
      path,
      pathMatch: 'full' as const,
      data: { settingsKind: kind },
      canMatch: [canRetain],
      loadComponent: () => import('./standalone/retained'),
    })),
    ...original,
  ];
}
export default settingsRoutes();
