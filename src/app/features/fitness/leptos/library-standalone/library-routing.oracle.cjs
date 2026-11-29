const assert = require('node:assert/strict');
const { test } = require('node:test');
require('tsx/cjs');
const { documentWorkoutRoute } = require('../document-route');
const { joinTrainingPanels } = require('../training-navigation');

test('the library keeps its own release flag and its canonical route', () => {
  assert.equal(
    documentWorkoutRoute('/training/exercises/?q=1#guide', false, true),
    '/training/exercises',
  );
  assert.equal(documentWorkoutRoute('/training/exercises', true, false), null);
  assert.equal(documentWorkoutRoute('/tabs/fitness/exercises', true, true), null);
  assert.equal(documentWorkoutRoute('/training/history', true, false), '/training/history');
});

test('mounts the exercise library lazily and releases a guide delivered after switching accounts', async () => {
  const visited = [];
  const create = (name) => ({
    mount: async () => visited.push(name + ' mounted'),
    refresh: () => visited.push(name + ' refreshed'),
    detach: () => visited.push(name + ' detached'),
    free: () => visited.push(name + ' freed'),
  });
  const history = create('history'),
    library = create('library'),
    workout = create('workout');
  let load;
  const pending = new Promise((resolve) => {
    load = resolve;
  });
  let opens = 0;
  const panel = joinTrainingPanels(
    workout,
    async () => history,
    () => {
      opens++;
      return pending;
    },
  );
  await panel.mount({}, '/training/history');
  assert.equal(opens, 0);
  const first = panel.mount({}, '/training/exercises');
  const second = panel.mount({}, '/training/exercises');
  await panel.mount({}, '/training/session');
  panel.free();
  load(library);
  await Promise.all([first, second]);
  assert.equal(opens, 1);
  assert.deepEqual(visited, [
    'history mounted',
    'history detached',
    'workout mounted',
    'workout freed',
    'history freed',
    'library freed',
  ]);
});

test('switches between library and history and delivers Back only to the visible panel', async () => {
  const visited = [];
  const workout = { free() {} };
  const create = (name) => ({
    async mount() {
      visited.push('mount ' + name);
    },
    detach() {
      visited.push('detach ' + name);
    },
    back() {
      visited.push('back ' + name);
      return true;
    },
    free() {},
  });
  const panel = joinTrainingPanels(
    workout,
    async () => create('history'),
    async () => create('library'),
  );
  await panel.mount({}, '/training/exercises');
  assert.equal(panel.back(), true);
  panel.day('2026-11-29');
  await panel.mount({}, '/training/history');
  assert.equal(panel.back(), true);
  assert.deepEqual(visited, [
    'mount library',
    'back library',
    'detach library',
    'mount history',
    'back history',
  ]);
  panel.free();
});
