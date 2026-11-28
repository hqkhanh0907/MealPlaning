import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { AccountSession } from '../../../core/account/account-session';
import { retainedDashboard } from '../../dashboard/leptos/resident';
import { loadCalendarPage } from './calendar-renderer';
export default [
  {
    path: '',
    loadComponent: () => {
      if (retainedDashboard(inject(AccountSession).dataBinding())?.mountCalendar)
        return import('./standalone/retained.page');
      return loadCalendarPage();
    },
  },
] satisfies Routes;
