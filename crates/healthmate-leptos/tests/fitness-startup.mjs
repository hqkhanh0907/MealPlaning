import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
export async function fitnessStartup({ cdp, ev, visible, click, wait, origin, angular, report }) {
  for (const file of ['./management-startup-fixture.js', './fitness-startup-fixture.js']) {
    const fixture = await readFile(new URL(file, import.meta.url), 'utf8');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: fixture });
  }
  const go = (path) => cdp('Page.navigate', { url: origin + path });
  const today = '[data-rust-startup=fitness][data-fitness-route="/training/today"] ';
  const session = '[data-rust-startup=fitness][data-fitness-route="/training/session"] ';
  const active = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    const resources = await ev(
      "performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname.split('/').at(-1))",
    );
    assert.deepEqual(
      resources.filter((n) => angular.has(n)),
      [],
    );
    assert.equal(await visible('[data-testid=tab-fitness]'), false);
  };
  await go('/training/today');
  await wait(() => visible(today + '[data-fit-today]'), 'standalone Fitness Today at cold start');
  await wait(() => ev("fitnessTestCalls.some(x=>x.op==='fitnessHome')"), 'bound SQLite home');
  await active();
  await wait(() => visible(today + '[data-testid=workout-tab-plans]'), 'training navigation');
  await click(today + '[data-testid=start-free]');
  await wait(() => visible(session + '[data-fit-active]'), 'free session within the same document');
  await active();
  assert.ok(!(await visible('[data-fit-nav]')));
  await click(session + '[data-fitness-act=cancel]');
  await wait(
    () => visible('ion-alert .alert-button-role-cancel'),
    'cancellation confirmation presented',
  );
  await ev('window.fitnessTestBack()');
  await wait(
    async () => !(await visible('ion-alert .alert-button-role-cancel')),
    'first hardware Back dismisses the Ionic alert',
  );
  assert.equal(await ev('location.pathname'), '/training/session');
  assert.equal(await ev("fitnessTestCalls.filter(x=>x.op==='cancelSession').length"), 0);
  report.fitnessAlertBack = true;
  await click(session + '[data-testid=workout-back]');
  await wait(() => visible(today + '[data-fit-today]'), 'toolbar Back to Today');
  await ev('window.fitnessTestBack()');
  await wait(
    () => visible('[data-rust-startup=dashboard]:not(.ion-page-hidden) .dashboard-hero'),
    'cold Today default origin',
  );
  report.fitnessColdStart = true;
  const catalog = '/tabs/management?origin=a%2Fb%20c&flag=x%26y#workout';
  await go(catalog);
  await wait(
    () => visible('[data-rust-startup=management] .search-input'),
    'known catalogue source',
  );
  const documentAtOrigin = await ev('performance.timeOrigin');
  await click('[data-testid=tab-fitness]');
  await wait(
    () => visible(today + '[data-testid=resume-workout]'),
    'Today sees actual active session',
  );
  await active();
  await click(today + '[data-testid=resume-workout]');
  await wait(() => visible(session + '[data-fit-active]'), 'resume active session');
  await ev('window.fitnessTestBack()');
  await wait(
    () => visible(today + '[data-testid=resume-workout]'),
    'OS Back returns from Session to Today',
  );
  await click(today + '[data-testid=workout-back]');
  await wait(
    () => visible('[data-rust-startup=management]:not(.ion-page-hidden) .search-input'),
    'toolbar Back returns to catalogue',
  );
  assert.equal(await ev('location.pathname+location.search+location.hash'), catalog);
  assert.equal(await ev('performance.timeOrigin'), documentAtOrigin);
  report.fitnessOrigin = true;
  await click('[data-testid=tab-fitness]');
  await wait(() => visible(today + '[data-fit-nav]'), 'training routes again');
  await click(today + '[data-testid=workout-tab-history]');
  await wait(() => visible('app-leptos-workout-history'), 'secondary history loads Ionic');
  assert.equal(await ev("!!document.querySelector('[ng-version]')"), true);
  await click('ion-tabs [data-testid=workout-tab-today]');
  await wait(
    () => visible('[data-rust-retained=fitness] [data-testid=resume-workout]'),
    'retained Today inside Ionic',
  );
  const bars = () =>
    ev(
      '[...document.querySelectorAll("ion-tab-bar")].filter(e=>e.getBoundingClientRect().height && !e.closest(".ion-page-hidden,[hidden]")).length',
    );
  await wait(async () => (await bars()) === 1, 'retained Today shows only the training tab bar');
  await click('[data-rust-retained=fitness] [data-testid=resume-workout]');
  await wait(
    () =>
      visible(
        '[data-rust-retained=fitness] [data-fitness-route="/training/session"] [data-fit-active]',
      ),
    'Ionic retains active Session',
  );
  await wait(
    async () => (await bars()) === 0,
    'Session is a full-screen page after the Ionic transition',
  );
  await click('[data-rust-retained=fitness] [data-testid=workout-back]');
  await wait(
    () => visible('[data-rust-retained=fitness] [data-testid=resume-workout]'),
    'retained Today after toolbar Back',
  );
  await click('[data-rust-retained=fitness] [data-testid=workout-back]');
  await wait(
    () => visible('app-retained-management .search-input'),
    'origin restored after secondary host',
  );
  assert.equal(await ev('location.pathname+location.search+location.hash'), catalog);
  report.fitnessHandoff = true;
  await go('/training/session');
  await wait(
    () => visible(session + '[data-fit-active]'),
    'cold Session opens its own saved workout',
  );
  await active();
  assert.equal(await ev("fitnessTestCalls.filter(x=>x.op==='startFreeSession').length"), 0);
  await ev('window.fitnessTestBack()');
  await wait(
    () => visible(today + '[data-testid=resume-workout]'),
    'cold Session has Today as its Back destination',
  );
  await ev('window.fitnessTestBack()');
  await wait(
    () => visible('[data-rust-startup=dashboard]:not(.ion-page-hidden) .dashboard-hero'),
    'safe default after cold Session',
  );
  report.fitnessColdSession = true;
  await ev("sessionStorage.setItem('holdInitialManagementRead','yes')");
  await go(catalog);
  await wait(
    () => ev("typeof window.finishManagementOpen==='function'"),
    'cold catalogue read is pending',
  );
  await click('[data-testid=tab-fitness]');
  await wait(
    () => visible(today + '[data-testid=resume-workout]'),
    'Fitness accepted while the initial catalogue reads',
  );
  await ev('window.finishManagementOpen()');
  await wait(
    () => ev("dashboardCalls.some(c=>c.p==='MealPlanSeed' && c.op==='seedFoodCatalog')"),
    'document completed initial signed-in startup',
  );
  await active();
  assert.ok(await visible(today + '[data-testid=resume-workout]'));
  await ev('window.fitnessTestBack()');
  await wait(
    () => visible('[data-rust-startup=management]:not(.ion-page-hidden) .search-input'),
    'early Fitness entry returns to the source',
  );
  assert.equal(await ev('location.pathname+location.search+location.hash'), catalog);
  report.fitnessInitialCatalogRace = true;
  await go('/tabs/dashboard');
  await wait(
    () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
    'Dashboard before enabling workout reminders',
  );
  const checks = () =>
    ev("dashboardCalls.filter(c=>c.p==='LocalNotifications' && c.m==='checkPermissions').length");
  await wait(async () => (await checks()) > 0, 'initial signed-in reminder reconciliation');
  const before = await checks();
  await ev("localStorage.setItem('mealplan.workout-reminder.v1:aaaaaaaaaaaaaaa','1')");
  await click('[data-testid=tab-fitness]');
  await wait(() => visible(today + '[data-testid=resume-workout]'), 'Today with workout reminders');
  await wait(
    async () => (await checks()) > before,
    'workout seed used the signed-in reminder runtime',
  );
  assert.equal(
    await ev("dashboardCalls.some(c=>c.p==='LocalNotifications'&&c.m==='requestPermissions')"),
    false,
  );
  report.fitnessReminderRuntime = true;
  await go('/tabs/dashboard');
  await wait(
    () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
    'before an account changes while reading',
  );
  await ev('window.fitnessTestHoldHome=true');
  await click('[data-testid=tab-fitness]');
  await wait(
    () => ev("typeof window.fitnessTestFinishHome==='function'"),
    'held native workout read',
  );
  await ev("sessionStorage.setItem('dashboardRevoked','yes');window.fitnessTestFinishHome()");
  await wait(
    () => visible('[data-rust-startup=account] form'),
    'expired workout returns to sign-in',
  );
  assert.equal(await visible(session + '[data-fit-active]'), false);
  report.fitnessRevoked = true;
}
