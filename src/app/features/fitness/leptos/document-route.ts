import type { FitnessRoute } from './standalone/types';
import { standaloneFitnessHistoryEnabled } from './history-standalone/enabled';
import { standaloneFitnessLibraryEnabled } from './library-standalone/enabled';
import { standaloneFitnessPlansEnabled } from './plans-standalone/enabled';

export type TrainingRoute =
  | FitnessRoute
  | '/training/history'
  | '/training/exercises'
  | '/training/plans';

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
  libraryEnabled = standaloneFitnessLibraryEnabled,
  plansEnabled = standaloneFitnessPlansEnabled,
): TrainingRoute | null {
  const path = pathname(url);
  if (path === '/training/today' || path === '/training/session') return path;
  if (historyEnabled && path === '/training/history') return path;
  if (libraryEnabled && path === '/training/exercises') return path;
  if (plansEnabled && path === '/training/plans') return path;
  return workoutAliasRedirect(path, historyEnabled);
}
