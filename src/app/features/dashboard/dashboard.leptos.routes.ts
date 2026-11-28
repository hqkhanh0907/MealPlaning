import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { AccountSession } from '../../core/account/account-session';
import { retainedDashboard } from './leptos/resident';
import { loadDashboardRenderer } from './leptos-renderer';

export default [
  {
    path: '',
    loadComponent: () => {
      if (retainedDashboard(inject(AccountSession).dataBinding()))
        return import('./leptos/retained.page');
      return loadDashboardRenderer().then(
        () => import('./leptos-dashboard.page'),
        () => import('./dashboard.page'),
      );
    },
  },
] satisfies Routes;
