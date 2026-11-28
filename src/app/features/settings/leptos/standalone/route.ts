import type { SettingsKind } from '../settings-renderer';

export function settingsRoute(url: string): SettingsKind | null {
  const match = /^\/settings(?:\/(name|body|goals|activity))?\/?$/.exec(url.split(/[?#]/, 1)[0]);
  return match ? ((match[1] as SettingsKind | undefined) ?? 'home') : null;
}
