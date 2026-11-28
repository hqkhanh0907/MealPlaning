const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Injector, runInInjectionContext } = require('@angular/core');
const { Database } = require('../services/database/database.ts');
const { MIGRATION_REGISTRY } = require('../services/database/migrations.ts');
const { ExercisePlaceRepository } = require('../repositories/exercise-place.repository.ts');

module.exports = async function sqliteRecovery(revision, runtime, { load, tokens, tokenPaths }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-session-recovery-')),
    file = path.join(dir, 'account.sqlite');
  const storage = new Map(),
    calls = [];
  let drop = false,
    seq = 0,
    sql;
  const uuid = () => `40000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
  const overrides = {
    uuid: { v4: uuid },
    './fitness-session-runtime': { fitnessSessionRuntime: () => runtime },
  };
  for (const [name, p] of Object.entries(tokenPaths)) overrides[p] = { [name]: tokens[name] };
  const { FitnessStore } = load('src/app/core/stores/fitness.store.ts', revision, overrides);
  const { WorkoutRepository } = load(
    'src/app/core/repositories/workout.repository.ts',
    revision,
    {},
  );
  const open = () => {
    sql = new DatabaseSync(file);
    sql.exec('PRAGMA foreign_keys=ON');
  };
  const db = {
    getOne: async (s, v = []) => sql.prepare(s).get(...v) ?? null,
    query: async (s, v = []) => sql.prepare(s).all(...v),
    execute: async (s, v = []) => sql.prepare(s).run(...v),
    withTransaction: async (work) => {
      if (sql.isTransaction) return work();
      sql.exec('BEGIN IMMEDIATE');
      try {
        const v = await work();
        sql.exec('COMMIT');
        return v;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  global.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const count = () => sql.prepare('SELECT count(*) AS n FROM workout_set').get().n;
  const snapshot = () =>
    sql
      .prepare('SELECT id,weight_kg,reps,rest_seconds,status FROM workout_set ORDER BY set_number')
      .all();
  function application() {
    const places = { getDefaultId: async () => null };
    const repo = runInInjectionContext(
      Injector.create({
        providers: [
          { provide: Database, useValue: db },
          { provide: ExercisePlaceRepository, useValue: places },
        ],
      }),
      () => new WorkoutRepository(),
    );
    const workouts = {
      getActiveSession: () => repo.getActiveSession(),
      lastSets: (p) => repo.lastSets(p),
      progressSummary: async () => null,
      addSet: async (...args) => {
        calls.push(args[2]);
        const reply = await repo.addSet(...args);
        if (drop) {
          drop = false;
          throw Error('synthetic response lost after SQLite commit');
        }
        return reply;
      },
    };
    const deps = {
      AccountSession: { current: () => ({ id: 'owner-a' }) },
      WorkoutRepository: workouts,
      ExercisePlaceRepository: places,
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
    return runInInjectionContext(
      Injector.create({
        providers: Object.entries(deps).map(([n, v]) => ({ provide: tokens[n], useValue: v })),
      }),
      () => new FitnessStore(),
    );
  }
  try {
    open();
    for (const m of MIGRATION_REGISTRY) {
      for (const stmt of m.statements) sql.exec(stmt);
      sql.exec('PRAGMA user_version=' + m.version);
    }
    sql.exec(
      "INSERT INTO exercise(id,name,muscle_group,category,equipment,source,created_at) VALUES('dumbbell-floor-press','Tạ','chest','compound','dumbbell','db','2026-11-28'); INSERT INTO workout_session(id,date,mode,origin,started_at,created_at,status) VALUES('s','2026-11-28','free','free','2026-11-28T08:00:00Z','2026-11-28','active'); INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order) VALUES('ex','s','dumbbell-floor-press',0)",
    );
    let store = application();
    await store.refresh();
    store.updateWeight('12');
    store.updateReps('8');
    store.updateRestSeconds('90');
    drop = true;
    await store.logSet();
    assert.equal(count(), 1);
    assert.equal(store.restSeconds(), 0);
    await store.logSet();
    assert.equal(count(), 1);
    assert.equal(calls[0], calls[1]);
    assert.equal(store.restSeconds(), 90);
    store.updateWeight('15');
    store.updateReps('9');
    drop = true;
    await store.logSet();
    assert.equal(count(), 2);
    const before = snapshot();
    sql.close();
    open();
    store = application();
    await store.refresh();
    assert.equal(store.selectedWorkoutExerciseId(), 'ex');
    assert.equal(store.setDraft().weightKg, '15');
    assert.equal(store.setDraft().reps, '');
    assert.notEqual(store.slotId, calls.at(-1));
    assert.equal(store.restSeconds(), 0);
    assert.deepEqual(snapshot(), before);
    return { rows: before, slots: calls, rest: store.restSeconds(), draft: store.setDraft() };
  } finally {
    sql?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
