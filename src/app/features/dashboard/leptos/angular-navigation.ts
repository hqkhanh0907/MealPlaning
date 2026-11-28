import { NavigationCancel, NavigationEnd, NavigationError, Router } from '@angular/router';
import { firstValueFrom, filter } from 'rxjs';
import { appBootstrap } from '../../../../main';
import { AccountSession } from '../../../core/account/account-session';
import { CalendarStore } from '../../../core/stores/calendar.store';
import { ProfileStore } from '../../../core/stores/profile.store';
import { ReminderCoordinator } from '../../../core/services/notifications/reminder-coordinator';

export async function readSavedProfile(binding: string): Promise<void> {
  const app = await appBootstrap;
  if (app.injector.get(AccountSession).dataBinding() === binding)
    await app.injector.get(ProfileStore).loadProfile();
}

export async function refreshRoutedReminders(
  binding: string,
  granted: true | undefined,
  stillOwner: () => Promise<boolean>,
): Promise<void> {
  const app = await appBootstrap;
  const account = app.injector.get(AccountSession);
  if (account.dataBinding() !== binding) return;
  await app.injector
    .get(ReminderCoordinator)
    .refresh(granted, async () => account.dataBinding() === binding && (await stillOwner()));
}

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
