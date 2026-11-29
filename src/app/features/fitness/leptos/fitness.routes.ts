import { inject, type Type } from '@angular/core';
import type { Routes } from '@angular/router';
import { WorkoutNavigation } from '../workout-navigation';
import { loadFitness } from './renderer';
import { dashboardDocument } from '../../dashboard/leptos/resident';
import { standaloneFitnessHistoryEnabled } from './history-standalone/enabled';
import { standaloneFitnessLibraryEnabled } from './library-standalone/enabled';
import { standaloneFitnessPlansEnabled } from './plans-standalone/enabled';

async function page(
  load: () => Promise<{ default: Type<unknown> }>,
  original: () => Promise<{ default: Type<unknown> }>,
): Promise<Type<unknown>> {
  try {
    await loadFitness();
  } catch {
    return (await original()).default;
  }
  return (await load()).default;
}
export default [
  {
    path: 'session',
    loadComponent: () =>
      dashboardDocument.resident?.mountFitness
        ? import('./retained-fitness.page').then((m) => m.default)
        : page(
            () => import('./session.page'),
            () => import('../fitness.page'),
          ),
  },
  {
    path: '',
    canActivate: [() => inject(WorkoutNavigation).rememberOrigin()],
    loadComponent: () => import('../workout-tabs'),
    children: [
      {
        path: 'today',
        loadComponent: () =>
          dashboardDocument.resident?.mountFitness
            ? import('./retained-fitness.page').then((m) => m.default)
            : page(
                () => import('./today.page'),
                () => import('../today/workout-today'),
              ),
      },
      {
        path: 'plans',
        loadComponent: () =>
          standaloneFitnessPlansEnabled && dashboardDocument.resident?.mountFitness
            ? import('./retained-fitness.page').then((m) => m.default)
            : page(
                () => import('./plans.page'),
                () => import('../plans/workout-plans'),
              ),
      },
      {
        path: 'exercises',
        loadComponent: () =>
          standaloneFitnessLibraryEnabled && dashboardDocument.resident?.mountFitness
            ? import('./retained-fitness.page').then((m) => m.default)
            : page(
                () => import('./library.page'),
                () => import('../library/workout-library'),
              ),
      },
      {
        path: 'history',
        loadComponent: () =>
          standaloneFitnessHistoryEnabled && dashboardDocument.resident?.mountFitness
            ? import('./retained-fitness.page').then((m) => m.default)
            : page(
                () => import('./history.page'),
                () => import('../history/history.page'),
              ),
      },
      { path: '', pathMatch: 'full', redirectTo: 'today' },
    ],
  },
] satisfies Routes;
