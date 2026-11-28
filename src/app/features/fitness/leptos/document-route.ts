import type { FitnessRoute } from './standalone/types';
import { standaloneFitnessHistoryEnabled } from './history-standalone/enabled';

export type TrainingRoute = FitnessRoute | '/training/history';

function pathname(url: string): string {
  return url.split(/[?#]/, 1)[0].replace(/\/$/, '');
}

export function workoutAliasRedirect(
  url: string,
  historyEnabled = standaloneFitnessHistoryEnabled,
): '/training/history' | null {
  return historyEnabled && pathname(url) === '/tabs/fitness/history' ? '/training/history' : null;
}

export function documentWorkoutRoute(
  url: string,
  historyEnabled = standaloneFitnessHistoryEnabled,
): TrainingRoute | null {
  const path = pathname(url);
  if (path === '/training/today' || path === '/training/session') return path;
  if (historyEnabled && path === '/training/history') return path;
  return workoutAliasRedirect(path, historyEnabled);
}
