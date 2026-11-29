import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function libraryFixture() {
  const native = window.Capacitor.nativePromise.bind(window.Capacitor);
  window.libraryBindings = [];
  window.Capacitor.nativePromise = (plugin, method, args, ...rest) => {
    if (
      plugin !== 'MealPlanWorkout' ||
      method !== 'apply' ||
      !['fitnessLibraryExercises', 'fitnessPlaces'].includes(args.command.op)
    )
      return native(plugin, method, args, ...rest);
    window.libraryBindings.push([args.ownerId, args.generation]);
    const row = {
      id: 'ab-wheel-rollout',
      name: 'Ab Wheel Rollout',
      name_vi: 'Lăn bánh xe tập bụng',
      muscle_group: 'core',
      equipment: 'ab wheel',
      instructions: '',
      category: 'compound',
      source: 'db',
      created_at: '2026-11-29',
    };
    return Promise.resolve({
      ownerId: args.ownerId,
      generation: args.generation,
      reason: '',
      value: args.command.op === 'fitnessLibraryExercises' ? [row] : [],
    });
  };
}

export async function fitnessLibraryStartup({
  cdp,
  ev,
  visible,
  click,
  wait,
  angular,
  origin,
  report,
}) {
  const { outputs } = JSON.parse(await readFile(process.argv[3], 'utf8'));
  const key = Object.keys(outputs).find((key) =>
    outputs[key].entryPoint?.endsWith('fitness/leptos/library-standalone/panel.ts'),
  );
  assert.ok(key, 'the library has a lazy entry');
  const asset = key.split('/').at(-1);
  const resources = () =>
    ev(
      "performance.getEntriesByType('resource').map(r => new URL(r.name).pathname.split('/').at(-1))",
    );
  const loaded = async () => (await resources()).filter((name) => name === asset).length;
  for (const name of ['management-startup-fixture.js', 'fitness-startup-fixture.js'])
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: await readFile(new URL(name, import.meta.url), 'utf8'),
    });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + String(libraryFixture) + ')()',
  });
  const root = '[data-rust-startup=fitness-library] ';
  const row = root + '[data-exercise-id=ab-wheel-rollout]';
  const noAngular = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version]')"), false);
    assert.deepEqual(
      (await resources()).filter((name) => angular.has(name)),
      [],
    );
  };
  const cold = '/training/exercises?from=search#exercise';
  await cdp('Page.navigate', { url: origin + cold });
  await wait(() => visible(row), 'direct library entry');
  await noAngular();
  assert.equal(await ev('location.pathname+location.search+location.hash'), cold);
  assert.deepEqual(await ev('libraryBindings[0]'), ['aaaaaaaaaaaaaaa', 'synthetic-dashboard-1']);
  await click(row);
  await wait(() => visible('ion-modal [data-guide-id=ab-wheel-rollout]'), 'guide opens');
  await ev('window.fitnessTestBack()');
  await wait(
    async () => !(await visible('ion-modal [data-guide-id=ab-wheel-rollout]')),
    'Back closes the guide',
  );
  assert.equal(await ev('location.pathname+location.search+location.hash'), cold);
  await ev('window.fitnessTestBack()');
  await wait(
    () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
    'library Back returns to dashboard',
  );
  report.fitnessLibraryCold = true;

  const source = '/tabs/management?source=exercises#catalogue';
  await cdp('Page.navigate', { url: origin + source });
  await wait(() => visible('[data-rust-startup=management] .search-input'), 'management source');
  const documentId = await ev('performance.timeOrigin');
  await click('[data-testid=tab-fitness]');
  const today = '[data-rust-startup=fitness] ';
  await wait(() => visible(today + '[data-fit-nav]'), 'today navigation');
  assert.equal(await loaded(), 0);
  await click(today + '[data-testid=workout-tab-exercises]');
  await wait(() => visible(row), 'lazy library');
  assert.equal(await loaded(), 1);
  await noAngular();
  await click(root + '[data-picker-back]');
  await wait(
    () => ev('location.pathname+location.search+location.hash === ' + JSON.stringify(source)),
    'library returns to exact management URL',
  );
  assert.equal(await ev('performance.timeOrigin'), documentId);
  report.fitnessLibraryLazy = true;

  await click('[data-testid=tab-fitness]');
  await click(today + '[data-testid=workout-tab-plans]');
  await wait(() => visible('app-leptos-workout-plans'), 'Ionic Plans');
  await click('app-workout-tabs ion-tab-bar [data-testid=workout-tab-exercises]');
  await wait(() => visible('[data-rust-retained=fitness] ' + row), 'retained library');
  assert.equal(await visible('[data-rust-retained=fitness] [data-library-navigation]'), false);
  await click(row);
  await wait(() => visible('ion-modal [data-guide-id=ab-wheel-rollout]'), 'retained guide opens');
  await ev('window.fitnessTestBack()');
  await wait(
    async () => !(await visible('ion-modal [data-guide-id=ab-wheel-rollout]')),
    'retained guide Back',
  );
  assert.equal(await visible(row), true);
  report.fitnessLibraryRetained = true;
}
