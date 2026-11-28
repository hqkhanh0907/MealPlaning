const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Module } = require('node:module');
const { execFileSync } = require('node:child_process');
require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext, signal } = require('@angular/core');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../../..');
const old = process.env.FITNESS_SESSION_ORACLE_REVISION || '0bb366b5';
const tokenPaths = {
  AccountSession: '../account/account-session',
  ExerciseRepository: '../repositories/exercise.repository',
  ExercisePlaceRepository: '../repositories/exercise-place.repository',
  TrainingPlanRepository: '../repositories/training-plan.repository',
  WorkoutRepository: '../repositories/workout.repository',
  FitnessAi: '../services/ai/fitness-ai',
  NetworkStore: './network.store',
  ProfileStore: './profile.store',
  ReminderCoordinator: '../services/notifications/reminder-coordinator',
};
const tokens = Object.fromEntries(Object.keys(tokenPaths).map((n) => [n, class {}]));
function load(file, rev, overrides) {
  const source = rev
    ? execFileSync(
        'git',
        ['-C', process.env.FITNESS_SESSION_ORACLE_REPO || root, 'show', rev + ':' + file],
        { encoding: 'utf8' },
      )
    : fs.readFileSync(path.join(root, file), 'utf8');
  const m = new Module(path.join(root, file), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(path.dirname(m.filename));
  const fallback = m.require.bind(m);
  m.require = (id) => overrides[id] ?? fallback(id);
  m._compile(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    }).outputText,
    m.filename,
  );
  return m.exports;
}

async function storeTrace(rev, wasm) {
  let serial = 0,
    owner = 'aaaaa',
    fail = '',
    throwsStorage = false;
  const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
  const overrides = {
    uuid: { v4: uuid },
    './fitness-session-runtime': { fitnessSessionRuntime: () => wasm },
  };
  for (const [name, moduleName] of Object.entries(tokenPaths))
    overrides[moduleName] = { [name]: tokens[name] };
  const { FitnessStore } = load('src/app/core/stores/fitness.store.ts', rev, overrides);
  const data = new Map(),
    trace = [],
    calls = [];
  global.localStorage = {
    getItem: (k) => {
      if (throwsStorage) throw Error('no storage');
      return data.get(k) ?? null;
    },
    setItem: (k, v) => {
      if (throwsStorage) throw Error('no storage');
      data.set(k, String(v));
    },
    removeItem: (k) => {
      if (throwsStorage) throw Error('no storage');
      data.delete(k);
    },
  };
  const exercise = (id, exercise_id, extra) => ({
    id,
    exercise_id,
    exercise_name: id,
    exercise_name_vi: null,
    category: 'strength',
    equipment: null,
    planned_rest: 60,
    sets: [],
    ...extra,
  });
  const press = exercise('press-row', 'dumbbell-floor-press', {
    sets: [
      {
        id: 'old',
        status: 'logged',
        legacy_unit_unknown: 0,
        weight_kg: 24,
        reps: 8,
        rest_seconds: 75,
        effort: 'ok',
      },
      { id: 'skip', status: 'skipped', weight_kg: 96 },
      { id: 'unknown', status: 'logged', legacy_unit_unknown: 1, weight_kg: 120 },
    ],
  });
  const bike = exercise('bike-row', 'air-bike', {
    category: 'cardio',
    equipment: 'Bodyweight',
    planned_rest: 0,
  });
  const other = exercise('other-row', 'unknown-custom', { planned_rest: null });
  let session = { id: 'session', place_id: 'home', exercises: [press, bike, other] };
  const repo = {
    getActiveSession: async () => session,
    lastSets: async () => [
      { exercise_id: 'dumbbell-floor-press', weight_kg: 30, next_weight_kg: 40 },
    ],
    progressSummary: async () => null,
    addSet: async (id, input, slot) => {
      calls.push(['log', id, { ...input }, slot]);
      if (fail === 'before') {
        fail = '';
        throw Error('before commit');
      }
      const ex = session.exercises.find((x) => x.id === id);
      const set = {
        id: slot,
        status: 'logged',
        legacy_unit_unknown: 0,
        weight_kg: input.weightKg,
        reps: input.reps,
        duration_seconds: input.durationSeconds ?? null,
        rest_seconds: input.restSeconds,
        effort: input.effort,
        set_number: ex.sets.length + 1,
      };
      ex.sets.push(set);
      if (fail === 'after') {
        fail = '';
        throw Error('response lost');
      }
      return { set, session };
    },
    skipSet: async (id, kg, reps, slot) => {
      calls.push(['skip', id, kg, reps, slot]);
      const ex = session.exercises.find((x) => x.id === id);
      ex.sets.push({
        id: slot,
        status: 'skipped',
        weight_kg: kg,
        reps,
        set_number: ex.sets.length + 1,
      });
      return { session };
    },
  };
  const deps = {
    AccountSession: { current: () => (owner ? { id: owner } : null) },
    WorkoutRepository: repo,
    ExercisePlaceRepository: { getDefaultId: async () => null },
    TrainingPlanRepository: {
      listPlans: async () => [],
      getActivePlan: async () => null,
      getTodayTrainingDay: async () => null,
    },
    ExerciseRepository: {},
    FitnessAi: {},
    NetworkStore: { online: () => false },
    ProfileStore: { profile: () => null },
    ReminderCoordinator: { workoutEnabled: () => false },
  };
  const injector = Injector.create({
    providers: Object.entries(deps).map(([n, v]) => ({ provide: tokens[n], useValue: v })),
  });
  const make = () => runInInjectionContext(injector, () => new FitnessStore());
  let store = make();
  const refresh = () => store.refresh(new Date(2026, 10, 28, 12));
  const capture = (label) =>
    trace.push(
      JSON.parse(
        JSON.stringify({
          label,
          selected: store.selectedWorkoutExerciseId(),
          draft: store.setDraft(),
          slot: store.slotId,
          rest: store.restSeconds(),
          error: store.errorMessage(),
          last: store.lastLoggedSet(),
          calls,
          storage: [...data.entries()].sort(),
        }),
      ),
    );
  await refresh();
  capture('default from last logged known unit');
  assert.equal(store.setDraft().weightKg, '12');
  store.updateWeight('');
  store.updateReps('7');
  store.updateNotes('  Tạ 🥢\ud800  ');
  store.updateRestSeconds('85');
  store.updateEffort('hard');
  capture('custom fields');
  store = make();
  await refresh();
  capture('process restarts with stored draft and cursor');
  assert.equal(store.setDraft().weightKg, '');
  assert.equal(store.restSeconds(), 0);
  await store.logSet();
  capture('empty weight');
  assert.equal(calls.length, 0);
  store.updateReps('0');
  await store.logSet();
  capture('reps issue takes priority');
  store.updateWeight('0x10');
  store.updateReps('2e1');
  store.updateRestSeconds('0b1010');
  fail = 'before';
  await store.logSet();
  capture('uncommitted failed set');
  await store.logSet();
  capture('retry same slot');
  assert.equal(calls[0][3], calls[1][3]);
  assert.equal(store.restSeconds(), 10);
  store.updateWeight('2.5kg');
  store.updateReps('08 reps');
  await store.skipSet();
  capture('skip uses prefix numbers');
  assert.deepEqual(calls.at(-1).slice(2, 4), [5, 8]);
  store.selectWorkoutExercise(bike.id);
  capture('new timed draft');
  assert.equal(store.setDraft().weightKg, '0');
  store.updateWeight('0');
  store.updateReps('42');
  store.updateRestSeconds('0');
  await store.logSet();
  capture('timed success');
  assert.equal(calls.at(-1)[2].durationSeconds, 42);
  await store.repeatLastSet();
  capture('repeat timed set');
  store.updateReps('88s');
  await store.skipSet();
  capture('skip timed');
  for (const [label, selected, weight, reps, rest, error] of [
    ['paired weight above maximum', press, '251', '1', '90', 'Mức tạ phải từ 0 đến 500 kg.'],
    [
      'blank weight before invalid rest',
      press,
      '',
      '4',
      '601',
      'Nhập mức tạ thực tế. Nhập 0 nếu tập không thêm tạ.',
    ],
    ['invalid rest', press, '0', '4', '601', 'Thời gian nghỉ phải từ 0 đến 600 giây.'],
    [
      'invalid repetition amount',
      press,
      '10',
      '101',
      '60',
      'Số lần phải là số nguyên từ 1 đến 100.',
    ],
    ['invalid timed amount', bike, '0', '86401', '0', 'Nhập thời gian tập từ 1 đến 86.400 giây.'],
    ['non-finite weight', press, 'Infinity', '1', '30', 'Mức tạ phải từ 0 đến 500 kg.'],
  ]) {
    store.selectWorkoutExercise(selected.id);
    store.updateWeight(weight);
    store.updateReps(reps);
    store.updateRestSeconds(rest);
    const count = calls.length;
    await store.logSet();
    capture(label);
    assert.equal(store.errorMessage(), error);
    assert.equal(calls.length, count);
  }
  store.selectWorkoutExercise(other.id);
  capture('unknown exercise');
  store.updateWeight('11');
  store.updateReps('8');
  fail = 'after';
  await store.logSet();
  const committed = calls.at(-1)[3];
  capture('native committed but reply lost');
  store = make();
  await refresh();
  capture('committed slot rejected during recovery');
  assert.notEqual(store.slotId, committed);
  assert.equal(store.setDraft().reps, '');
  assert.equal(store.restSeconds(), 0);
  const key = 'fitness:draft:aaaaa:press-row';
  for (const [label, raw] of [
    ['legacy two-hand total', JSON.stringify({ weightKg: '40', reps: '8' })],
    ['legacy missing weight', '{}'],
    ['empty persisted slot', '{"slot":"","weightKg":"18","reps":"2"}'],
    ['wrong exercise', JSON.stringify({ weightKg: '999', exerciseId: 'another', slot: 'saved' })],
    [
      'known consumed slot',
      JSON.stringify({ weightKg: '999', exerciseId: press.exercise_id, slot: 'old' }),
    ],
    ['malformed document', '{no'],
    ['null document', 'null'],
    [
      'metadata types accepted',
      JSON.stringify({
        slot: 'existing',
        weightKg: '',
        reps: '0xA',
        restSeconds: 35,
        effort: 'unknown',
        notes: '\udc00',
      }),
    ],
  ]) {
    data.set(key, raw);
    store.selectWorkoutExercise(press.id);
    capture(label);
  }
  data.set('fitness:draft:aaaaa:bike-row', '{"unit":"reps","reps":"99","weightKg":"77"}');
  store.selectWorkoutExercise(bike.id);
  capture('timed draft rejects previous unit');
  owner = 'bbbbb';
  store = make();
  await refresh();
  capture('different owner');
  owner = null;
  store.updateNotes('guest');
  capture('local guest namespace');
  owner = 'aaaaa';
  throwsStorage = true;
  store.selectWorkoutExercise(press.id);
  store.updateNotes('still visible');
  capture('storage unavailable');
  throwsStorage = false;
  session = { id: 'empty', exercises: [] };
  await refresh();
  capture('empty session');
  session = null;
  await refresh();
  capture('no active session');
  return trace;
}
async function main() {
  const expected = await storeTrace(old, null);
  const timerExpected = timerTrace(old, null);
  const sqliteRecovery = require('./fitness-session-sqlite.oracle.cjs');
  const dbExpected = await sqliteRecovery(old, null, { load, tokens, tokenPaths });
  if (process.argv[2] === '--capture') {
    console.log(JSON.stringify({ store: expected, timer: timerExpected, database: dbExpected }));
    return;
  }
  const dir = process.argv[2] || path.join(root, 'target/leptos-web');
  const module = await import(
    'data:text/javascript;base64,' +
      fs.readFileSync(path.join(dir, 'healthmate_dashboard.js')).toString('base64')
  );
  await module.default({
    module_or_path: fs.readFileSync(path.join(dir, 'healthmate_dashboard_bg.wasm')),
  });
  assert.equal(typeof module.recoverWorkoutDraft, 'function');
  const exports = [
    'workoutDraftKey',
    'chooseWorkoutCursor',
    'recoverWorkoutDraft',
    'encodeWorkoutDraft',
    'lastUsableWorkoutSet',
    'prepareWorkoutLog',
    'prepareWorkoutSkip',
    'repeatWorkoutDraft',
    'createWorkoutRestClock',
  ];
  const calls = new Map();
  const watched = Object.fromEntries(
    exports.map((name) => [
      name,
      (...args) => {
        calls.set(name, (calls.get(name) ?? 0) + 1);
        return module[name](...args);
      },
    ]),
  );
  const actual = await storeTrace(null, watched);
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i++)
    assert.deepEqual(actual[i], expected[i], expected[i].label);
  assert.deepEqual(timerTrace(null, watched), timerExpected);
  assert.deepEqual(await sqliteRecovery(null, watched, { load, tokens, tokenPaths }), dbExpected);
  for (const name of exports) assert.ok(calls.get(name) > 0, name);
  console.log(
    expected.length +
      ' real FitnessStore transitions and ' +
      timerExpected.length +
      ' RestTimer clock steps matched',
  );
}
function timerTrace(rev, wasm) {
  const { RestTimer } = load('src/app/features/fitness/components/rest-timer/rest-timer.ts', rev, {
    '../../../../core/stores/fitness-session-runtime': { fitnessSessionRuntime: () => wasm },
    '@ionic/angular/standalone': { IonButton: class {}, IonIcon: class {} },
    ionicons: { addIcons() {} },
    'ionicons/icons': {},
  });
  const timer = Object.create(RestTimer.prototype);
  Object.assign(timer, {
    remaining: signal(0),
    isRunning: signal(false),
    seconds: () => 0,
    endsAt: 0,
    intervalId: null,
    clock: wasm?.createWorkoutRestClock() ?? null,
  });
  const original = Date.now,
    start = global.setInterval,
    stop = global.clearInterval;
  let now = 10000,
    callback = null,
    starts = 0,
    stops = 0;
  const trace = [];
  Date.now = () => now;
  global.setInterval = (fn) => {
    callback = fn;
    return ++starts;
  };
  global.clearInterval = () => {
    callback = null;
    stops++;
  };
  const take = (label) =>
    trace.push({ label, remaining: timer.remaining(), running: timer.isRunning(), starts, stops });
  try {
    timer.reset(-1.5);
    timer.start();
    take('negative');
    timer.reset(4.5);
    take('half rounds up');
    timer.start();
    take('started');
    timer.start();
    take('duplicate start ignored');
    now = 11001;
    callback();
    take('partial second');
    now = 9500;
    timer.updateRemaining();
    take('clock goes back');
    now = 15001;
    timer.updateRemaining();
    take('background delay');
    timer.reset(120);
    timer.start();
    take('restart');
    now = 16500;
    timer.updateRemaining();
    take('visible');
    timer.reset(120);
    take('manual reset');
    timer.reset(0);
    timer.start();
    take('skip');
    return trace;
  } finally {
    Date.now = original;
    global.setInterval = start;
    global.clearInterval = stop;
    timer.clock?.free();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
