const assert = require('node:assert/strict');
const { test } = require('node:test');
require('tsx/cjs');
const { documentWorkoutRoute, workoutAliasRedirect } = require('../document-route');

test('History follows the signed document flag and the published direct alias', () => {
  require('@angular/compiler');
  const { routes } = require('../../../../app.routes');
  const alias = routes.find((route) => route.path === 'tabs/fitness/history');
  assert.equal(alias.redirectTo, '/training/history');
  for (const url of [
    '/training/history',
    '/tabs/fitness/history',
    '/training/history/?day=1#sets',
  ]) {
    assert.equal(documentWorkoutRoute(url, true), '/training/history', url);
    assert.equal(documentWorkoutRoute(url, false), null, url);
  }
  for (const url of [
    '/training/plans',
    '/training/exercises',
    '/tabs/fitness/session',
    '/training/history/other',
  ]) {
    assert.equal(documentWorkoutRoute(url, true, false), null, url);
  }
  assert.equal(documentWorkoutRoute('/training/today?q=1#last', false), '/training/today');
  assert.equal(documentWorkoutRoute('/training/session', false), '/training/session');
  assert.equal(documentWorkoutRoute('/' + alias.path, true), alias.redirectTo);
});

test('routes retained events only to the visible panel and releases both owner-bound controllers', async () => {
  const { joinTrainingPanels } = require('../training-navigation');
  const events = [];
  const make = (name) =>
    Object.fromEntries(
      [
        'mount',
        'refresh',
        'suspend',
        'detach',
        'day',
        'online',
        'profile',
        'overlay',
        'back',
        'free',
      ].map((m) => [
        m,
        (...args) => {
          events.push([name, m, ...args]);
          return m === 'back';
        },
      ]),
    );
  const workout = make('workout'),
    history = make('history');
  let opened = 0;
  const panel = joinTrainingPanels(workout, async () => {
    opened++;
    return history;
  });
  const surface = {};
  await panel.mount(surface, '/training/today');
  assert.equal(opened, 0);
  await panel.mount(surface, '/training/history');
  panel.day('2026-11-29');
  panel.refresh();
  panel.profile({ id: 'fixture' });
  panel.online(true);
  assert.equal(panel.back(), true);
  await panel.mount(surface, '/training/session');
  panel.suspend();
  panel.day('2026-11-30');
  panel.refresh();
  panel.free();
  panel.free();
  assert.deepEqual(events, [
    ['workout', 'mount', surface, '/training/today'],
    ['workout', 'detach'],
    ['history', 'mount', surface],
    ['history', 'day', '2026-11-29'],
    ['history', 'refresh'],
    ['history', 'refresh'],
    ['history', 'back'],
    ['history', 'detach'],
    ['workout', 'mount', surface, '/training/session'],
    ['workout', 'suspend'],
    ['workout', 'free'],
    ['history', 'free'],
  ]);
  assert.equal(opened, 1);
});

test('ignores a late history mount after release, leaves the newer workout untouched, and propagates current errors', async () => {
  const { joinTrainingPanels } = require('../training-navigation');
  let deny, started;
  const mounted = new Promise((resolve) => {
    started = resolve;
  });
  const failure = Error('unavailable');
  const workout = {
    mount: async () => {
      throw failure;
    },
    detach() {},
    free() {},
  };
  const history = {
    mount: () =>
      new Promise((_, reject) => {
        deny = reject;
        started();
      }),
    detach() {},
    free() {},
  };
  const panel = joinTrainingPanels(workout, async () => history);
  const old = panel.mount({}, '/training/history');
  await mounted;
  await assert.rejects(panel.mount({}, '/training/session'), failure);
  deny(Error('outdated'));
  await old;
  panel.free();
});

test('clears the prior surface when opening the next panel fails before its controller exists', async () => {
  const { joinTrainingPanels } = require('../training-navigation');
  let detaches = 0;
  const workout = { mount: async () => {}, detach: () => detaches++, back: () => true, free() {} };
  const panel = joinTrainingPanels(workout, async () => {
    throw Error('History controller unavailable');
  });
  await panel.mount({}, '/training/session');
  await assert.rejects(panel.mount({}, '/training/history'), /controller unavailable/);
  assert.equal(detaches, 1);
  assert.equal(panel.back(), false);
  panel.free();
});

test('matches Angular redirect query and fragment semantics for the History alias', async () => {
  const previous = global.document;
  global.document = { querySelector: () => null, querySelectorAll: () => [], defaultView: null };
  let app;
  try {
    const { routes } = require('../../../../app.routes');
    const { createApplication } = require('@angular/platform-browser');
    const {
      Router,
      RoutesRecognized,
      provideRouter,
      withDisabledInitialNavigation,
    } = require('@angular/router');
    const { DOCUMENT } = require('@angular/common');
    const { provideLocationMocks } = require('@angular/common/testing');
    const alias = routes.find((route) => route.path === 'tabs/fitness/history');
    const config = [alias, { path: 'training/history', canActivate: [() => false], children: [] }];
    app = await createApplication({
      providers: [
        { provide: DOCUMENT, useValue: global.document },
        provideLocationMocks(),
        provideRouter(config, withDisabledInitialNavigation()),
      ],
    });
    const router = app.injector.get(Router);
    const actual = [];
    router.events.subscribe((event) => {
      if (event instanceof RoutesRecognized) actual.push(event.urlAfterRedirects);
    });
    for (const url of ['/tabs/fitness/history?test=1#sets', '/training/history?test=1#sets']) {
      await router.navigateByUrl(url);
      assert.equal(workoutAliasRedirect(url, true) ?? url, actual.at(-1));
      assert.equal(workoutAliasRedirect(url, false), null);
    }
  } finally {
    app?.destroy();
    if (previous === undefined) delete global.document;
    else global.document = previous;
  }
});

test('does not load the History renderer on the static Today import path', async () => {
  const { build } = require('esbuild');
  const { resolve, dirname, relative } = require('node:path');
  const root = resolve(__dirname, '../../../../../..');
  const out = await build({
    absWorkingDir: root,
    entryPoints: ['src/app/features/fitness/leptos/training-panel.ts'],
    outdir: 'build',
    write: false,
    metafile: true,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
  });
  const outputs = out.metafile.outputs;
  const entry = Object.entries(outputs).find(([, v]) =>
    v.entryPoint?.endsWith('training-panel.ts'),
  )[0];
  const visited = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    for (const dep of outputs[key].imports)
      if (!dep.external && dep.kind !== 'dynamic-import') {
        const name =
          dep.path in outputs ? dep.path : relative(root, resolve(root, dirname(key), dep.path));
        visit(name);
      }
  }
  visit(entry);
  const uses = (key, source) =>
    Object.entries(outputs[key].inputs).some(
      ([path, v]) => v.bytesInOutput > 0 && path.endsWith(source),
    );
  const history = 'fitness/leptos/history-standalone/panel.ts';
  assert.ok(Object.keys(outputs).some((key) => uses(key, history)));
  assert.ok([...visited].some((key) => uses(key, 'fitness/leptos/standalone/panel.ts')));
  assert.ok(![...visited].some((key) => uses(key, history)), 'History is on the static Today path');
  assert.ok(
    !Object.keys(out.metafile.inputs).some((path) => path.includes('node_modules/@angular/')),
  );
});

test('coalesces deferred History creation and mounts only the latest visit', async () => {
  const { joinTrainingPanels } = require('../training-navigation');
  const seen = [];
  let finish,
    opened = 0;
  const history = { mount: async (host) => seen.push(host), free() {}, detach() {} };
  const workout = { mount: async () => {}, free() {}, detach() {} };
  const factory = new Promise((resolve) => {
    finish = resolve;
  });
  const panel = joinTrainingPanels(workout, () => {
    opened++;
    return factory;
  });
  const first = panel.mount('first', '/training/history');
  const last = panel.mount('last', '/training/history');
  finish(history);
  await Promise.all([first, last]);
  assert.equal(opened, 1);
  assert.deepEqual(seen, ['last']);
  panel.free();
});

test('frees a History controller delivered after the account document closed', async () => {
  const { joinTrainingPanels } = require('../training-navigation');
  let opened,
    finish,
    freed = 0,
    attached = 0;
  const started = new Promise((resolve) => {
    opened = resolve;
  });
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const workout = { free() {}, detach() {} };
  const panel = joinTrainingPanels(workout, () => {
    opened();
    return pending;
  });
  const opening = panel.mount({}, '/training/history');
  await started;
  panel.free();
  panel.free();
  finish({ free: () => freed++, mount: () => attached++ });
  await opening;
  assert.deepEqual([freed, attached], [1, 0]);
});

test('drops an obsolete factory error and permits a later History visit to retry loading', async () => {
  const { joinTrainingPanels } = require('../training-navigation');
  let rejectFirst,
    attempts = 0,
    mounts = 0;
  const first = new Promise((_, reject) => {
    rejectFirst = reject;
  });
  const workout = { mount: async () => {}, detach() {}, free() {} };
  const history = {
    mount: async () => {
      mounts++;
    },
    free() {},
  };
  const panel = joinTrainingPanels(workout, () =>
    ++attempts === 1 ? first : Promise.resolve(history),
  );
  const old = panel.mount({}, '/training/history');
  await panel.mount({}, '/training/today');
  rejectFirst(Error('old network error'));
  await old;
  await panel.mount({}, '/training/history');
  assert.deepEqual([attempts, mounts], [2, 1]);
  panel.free();
});
