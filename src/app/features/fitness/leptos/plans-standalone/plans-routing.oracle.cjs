const { test } = require('node:test');
const assert = require('node:assert/strict');
require('tsx/cjs');
const { documentWorkoutRoute } = require('../document-route');
const { joinTrainingPanels } = require('../training-navigation');

test('the plan list starts at its canonical route behind its own flag', () => {
  assert.equal(
    documentWorkoutRoute('/training/plans/?entry=home#day', false, false, true),
    '/training/plans',
  );
  assert.equal(documentWorkoutRoute('/training/plans', true, true, false), null);
  assert.equal(documentWorkoutRoute('/tabs/fitness/plans', true, true, true), null);
  assert.equal(documentWorkoutRoute('/training/plans/new', true, true, true), null);
});

test('plans receives profile and connectivity only while visible and keeps the original destination', async () => {
  const events = [];
  const make = (name) => ({
    mount: async () => events.push(name + ' mounted'),
    detach() {},
    free() {},
    refresh: () => events.push(name + ' refreshed'),
    back() {
      events.push(name + ' back');
      return true;
    },
  });
  const plans = {
    ...make('plans'),
    day: (value) => events.push(value),
    profile: (row) => events.push(row.id),
    online: (value) => events.push(value),
  };
  const training = joinTrainingPanels(
    make('workout'),
    async () => make('history'),
    async () => make('library'),
    async () => plans,
  );
  await training.mount({}, '/training/plans');
  training.profile({ id: 'an' });
  training.online(false);
  training.day('2026-11-29');
  assert.equal(training.back(), true);
  await training.mount({}, '/training/exercises');
  training.profile({ id: 'binh' });
  training.online(true);
  training.free();
  assert.deepEqual(events, [
    'plans mounted',
    'an',
    false,
    '2026-11-29',
    'plans back',
    'library mounted',
    'library refreshed',
  ]);
});
