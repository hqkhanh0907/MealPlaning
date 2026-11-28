import type { FitnessRoute } from './standalone/types';

export function documentWorkoutRoute(url: string): FitnessRoute | null {
  const path = url.split(/[?#]/, 1)[0].replace(/\/$/, '');
  return path === '/training/today' || path === '/training/session' ? path : null;
}
