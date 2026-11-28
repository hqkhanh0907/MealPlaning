const path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite'),
  { execFileSync } = require('node:child_process'),
  { Module } = require('node:module');
require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext } = require('@angular/core'),
  ts = require('typescript');
const root = path.resolve(__dirname, '../../../../../..');
const from = (p) => require(path.join(root, p));
const { NativeDatabase } = from('src/app/core/services/database/native-database.ts'),
  { Database } = from('src/app/core/services/database/database.ts');
const { MIGRATION_REGISTRY } = from('src/app/core/services/database/migrations.ts'),
  { prepareWorkspace } = from('src/app/core/account/workspace-snapshot.ts');
const env = process.env.FITNESS_HOME_ORACLE_REPO || root,
  rev =
    process.env.FITNESS_REPOSITORY_ORACLE_REVISION || '367faac28f12fedbcb9a0b7ef82b18dcb87d4cfe';
function source(file, imports = {}) {
  const p = 'src/app/core/repositories/' + file + '.ts',
    s = execFileSync('git', ['-C', env, 'show', rev + ':' + p], { encoding: 'utf8' });
  const m = new Module(path.join(root, p), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(path.dirname(m.id));
  const req = m.require.bind(m);
  m.require = (k) => imports[k] ?? req(k);
  m._compile(
    ts.transpileModule(s, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    }).outputText,
    m.id,
  );
  return m.exports;
}
const exercise = source('exercise.repository'),
  place = source('exercise-place.repository'),
  { TrainingPlanRepository } = source('training-plan.repository', {
    './exercise.repository': exercise,
  });
const { WorkoutRepository } = source('workout.repository', {
  './exercise-place.repository': place,
});
(async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const m of MIGRATION_REGISTRY) {
    for (const s of m.statements) sql.exec(s);
    sql.exec('PRAGMA user_version=' + m.version);
  }
  const db = new NativeDatabase('healthmate_fixture', 'aaaaaaaaaaaaaaa');
  let guards = 0,
    pending = 0;
  db.db = {
    execute: async (s) => sql.exec(s),
    query: async (s, v) => ({ values: sql.prepare(s).all(...v) }),
    run: async (s, v) => sql.prepare(s).run(...v),
    executeSet: async (a) => {
      for (const i of a) sql.prepare(i.statement).run(...i.values);
    },
  };
  db.scheduleWorkspace = async (b) => (b ? guards++ : pending++);
  await prepareWorkspace(db);
  const inj = Injector.create({
    providers: [
      { provide: Database, useValue: db },
      { provide: exercise.ExerciseRepository, useClass: exercise.ExerciseRepository },
      { provide: place.ExercisePlaceRepository, useClass: place.ExercisePlaceRepository },
    ],
  });
  const x = inj.get(exercise.ExerciseRepository),
    p = runInInjectionContext(inj, () => new TrainingPlanRepository()),
    w = runInInjectionContext(inj, () => new WorkoutRepository()),
    places = inj.get(place.ExercisePlaceRepository);
  const version = () => sql.prepare('SELECT change_version AS v FROM sync_workspace').get().v;
  const normalize = (v) =>
    JSON.parse(
      JSON.stringify(v, (k, x) =>
        ['updated_at', 'created_at'].includes(k) && /^\d{4}-\d\d-\d\d /.test(x) ? 'sql-clock' : x,
      ),
    );
  const steps = [];
  if (process.argv[2] === '--places-reference') {
    const id = 'b4e9c054-0537-43af-8985-2a8f71e1fbbf';
    const data = {
      id,
      name: '\uFEFF Phòng riêng \uFEFF',
      equipment: ['dumbbell', 'bench', 'dumbbell'],
    };
    const commands = [
      { op: 'fitnessPlaces' },
      { op: 'saveFitnessPlace', place: data },
      { op: 'saveFitnessPlace', place: data },
      { op: 'saveFitnessPlace', place: { ...data, name: '\u0085', equipment: null } },
      { op: 'saveFitnessPlace', place: { ...data, name: ' \uFEFF ' } },
      { op: 'saveFitnessPlace', place: { ...data, id: 'missing' } },
      { op: 'saveFitnessPlace', place: { id, name: 'Chưa rõ' } },
      { op: 'saveFitnessPlace', place: { ...data, equipment: [] } },
      { op: 'fitnessPlaces' },
    ];
    for (const cmd of commands) {
      guards = 0;
      pending = 0;
      const before = version();
      let v = null,
        error = null;
      try {
        v = cmd.op === 'fitnessPlaces' ? await places.list() : await places.save(cmd.place);
      } catch (e) {
        error = e.message;
      }
      const prefs = sql.prepare('SELECT key,value FROM workout_preference ORDER BY key').all();
      steps.push({
        command: cmd,
        value: v,
        error,
        guards,
        pending,
        delta: version() - before,
        prefs,
      });
    }
    process.stdout.write(JSON.stringify(steps));
    return;
  }
  const seed = async (label) => {
    const v = version();
    guards = 0;
    pending = 0;
    await p.ensurePresetPlans();
    steps.push({
      label,
      guards,
      pending,
      delta: version() - v,
      counts: ['exercise', 'training_plan', 'training_plan_day', 'planned_exercise'].map(
        (t) => sql.prepare('SELECT count(*) n FROM ' + t).get().n,
      ),
    });
  };
  const read = async (label, date) => {
    const v = version();
    guards = 0;
    pending = 0;
    const active = await w.getActiveSession(),
      placeId = await places.getDefaultId();
    const value = {
      plan: !!(await p.getActivePlan()),
      day: await p.getTodayTrainingDay(date),
      active,
      defaultPlace: placeId,
      last: await w.lastSets(active?.place_id ?? placeId),
      exercises: await x.list({ limit: 1000 }),
    };
    steps.push({ label, guards, pending, delta: version() - v, value });
  };
  await read('untouched', '2026-11-29');
  await seed('fresh');
  await seed('again');
  await read('no plan', '2026-11-29');
  const first = (await p.listPlans())[0];
  const activate = "UPDATE training_plan SET is_active=1 WHERE id='" + first.id + "'";
  sql.exec(activate);
  await read('planned Sunday', '2026-11-29');
  await read('planned Monday', '2026-11-30');
  const active =
    "INSERT INTO workout_session(id,date,mode,status,started_at,created_at) VALUES('live','2026-11-29','free','active','2026-11-28T20:11:33Z','2026-11-28T20:11:33Z')";
  sql.exec(active);
  await read('active', '2026-11-30');
  const payload = { steps: normalize(steps), activate, active };
  if (process.argv[2] === '--reference') process.stdout.write(JSON.stringify(payload));
  else {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    assert.deepEqual(normalize(input), payload.steps);
    console.log(steps.length + ' Fitness startup database steps matched');
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
