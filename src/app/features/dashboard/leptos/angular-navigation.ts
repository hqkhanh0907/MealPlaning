import { NavigationCancel, NavigationEnd, NavigationError, Router } from '@angular/router';
import { firstValueFrom, filter } from 'rxjs';
import { appBootstrap } from '../../../../main';
import { AccountSession } from '../../../core/account/account-session';
import { CalendarStore } from '../../../core/stores/calendar.store';

export async function enterAngularRoute(
  target: string,
  state: Record<string, string> | undefined,
  historyAlreadyMoved: boolean,
  bindCalendar: (invalidate: (binding: string) => void) => void,
  workoutOrigin?: string,
): Promise<boolean> {
  const app = await appBootstrap;
  if (workoutOrigin) {
    const { WorkoutNavigation } = await import('../../fitness/workout-navigation');
    app.injector.get(WorkoutNavigation).rememberOrigin(workoutOrigin);
  }
  bindCalendar((binding) => {
    if (app.injector.get(AccountSession).dataBinding() === binding)
      app.injector.get(CalendarStore).invalidationTick.update((n) => n + 1);
  });
  const router = app.injector.get(Router);
  if (!router.navigated) {
    await firstValueFrom(
      router.events.pipe(
        filter(
          (e) =>
            e instanceof NavigationEnd ||
            e instanceof NavigationCancel ||
            e instanceof NavigationError,
        ),
      ),
    );
  }
  if (!historyAlreadyMoved && !(await router.navigateByUrl(target, { state }))) return false;
  return router.url.split(/[?#]/, 1)[0] === target.split(/[?#]/, 1)[0];
}
