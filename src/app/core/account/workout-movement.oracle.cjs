const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Module } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
require('tsx/cjs');
require('@angular/compiler');
const ts = require('typescript');
const { Injector, runInInjectionContext } = require('@angular/core');
const { Database } = require('../services/database/database.ts');
const { NativeDatabase } = require('../services/database/native-database.ts');
const { MIGRATION_REGISTRY } = require('../services/database/migrations.ts');
const { prepareWorkspace } = require('./workspace-snapshot.ts');
const { ExercisePlaceRepository } = require('../repositories/exercise-place.repository.ts');
const root = path.resolve(__dirname, '../../../..');
const repoPath = 'src/app/core/repositories/workout.repository.ts';
const revision = process.env.WORKOUT_MOVEMENT_ORACLE_REVISION || '9e08a46d';
const original = execFileSync(
  'git',
  ['-C', process.env.WORKOUT_MOVEMENT_ORACLE_REPO || root, 'show', revision + ':' + repoPath],
  { encoding: 'utf8' },
);
const module_ = new Module(path.join(root, repoPath), module);
module_.filename = module_.id;
module_.paths = Module._nodeModulePaths(path.dirname(module_.id));
module_._compile(
  ts.transpileModule(original, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText,
  module_.id,
);
const { WorkoutRepository } = module_.exports;
const add = { op: 'addExerciseToSession', sessionId: 'current', exerciseId: 'biceps-curl' };
const replace = {
  op: 'replaceMovement',
  id: 'movement',
  replacement: 'biceps-curl',
  atPlace: false,
};
const set =
  "INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,status,created_at) VALUES('fixture-set','movement',1,15,6,90,'logged','2026-11-28')";
const base =
  fs.readFileSync(
    path.join(root, 'crates/healthmate-capacitor/tests/workout_start_fixture.sql'),
    'utf8',
  ) +
  "INSERT INTO workout_session(id,date,mode,status,place_id,started_at,created_at) VALUES('current','2026-11-29','free','active','gym','2026-11-29T01:00:00Z','2026-11-29');" +
  "INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order,planned_sets,planned_min,planned_max,planned_rest,planned_notes) VALUES('movement','current','push-up',2,3,7,12,60,'Conserver'),('second','current','side-plank',6,NULL,NULL,NULL,NULL,NULL);";
const cases = [
  ['append', add],
  ['append to empty', add, "DELETE FROM workout_exercise WHERE workout_session_id='current'"],
  ['explicit zero', { ...add, sortOrder: 0 }],
  ['negative order', { ...add, sortOrder: -5 }],
  ['fractional order', { ...add, sortOrder: 0.25 }],
  [
    'append after fractional maximum',
    add,
    "UPDATE workout_exercise SET sort_order=6.25 WHERE id='second'",
  ],
  ['existing ignores order', { ...add, exerciseId: 'push-up', sortOrder: 44 }],
  ['closed session', { ...add, sessionId: 'history' }],
  ['missing session', { ...add, sessionId: 'missing' }],
  ['missing exercise FK', { ...add, exerciseId: 'missing' }],
  ['add hydration failure', add, '', true],
  ['replace in place', replace],
  ['learn venue', { ...replace, atPlace: true }],
  [
    'replace prior substitute',
    replace,
    "UPDATE workout_exercise SET original_exercise_id='dumbbell-floor-press',use_at_place=1 WHERE id='movement'",
  ],
  ['preserve previous sets', replace, set],
  [
    'skipped counts for remaining',
    { ...replace, atPlace: true },
    set.replace("'logged'", "'skipped'"),
  ],
  [
    'all sets complete',
    replace,
    set + ";UPDATE workout_exercise SET planned_sets=1 WHERE id='movement'",
  ],
  [
    'nullable prescription',
    replace,
    set + ";UPDATE workout_exercise SET planned_sets=NULL WHERE id='movement'",
  ],
  ['duplicate', { ...replace, replacement: 'side-plank' }],
  ['same exercise', { ...replace, replacement: 'push-up' }],
  [
    'venue missing',
    { ...replace, atPlace: true },
    "UPDATE workout_session SET place_id=NULL WHERE id='current'",
  ],
  [
    'empty venue',
    { ...replace, atPlace: true },
    "UPDATE workout_session SET place_id='' WHERE id='current'",
  ],
  ['venue optional', replace, "UPDATE workout_session SET place_id=NULL WHERE id='current'"],
  ['no active move', { ...replace, id: 'missing' }],
  ['completed source', { ...replace, id: 'h-a' }],
  ['unknown replacement', { ...replace, replacement: 'missing' }],
  ['missing replacement after logged set', { ...replace, replacement: 'missing' }, set],
  [
    'split after fractional maximum',
    replace,
    set + ";UPDATE workout_exercise SET sort_order=6.25 WHERE id='second'",
  ],
  [
    'update trigger refuses substitution',
    replace,
    "CREATE TRIGGER reject_update BEFORE UPDATE OF exercise_id ON workout_exercise BEGIN SELECT RAISE(ABORT,'movement rejected'); END",
  ],
  [
    'trigger refuses insert',
    replace,
    set +
      ";CREATE TRIGGER rejected BEFORE INSERT ON workout_exercise BEGIN SELECT RAISE(ABORT,'movement rejected'); END",
  ],
  ['replace hydration failure', replace, '', true],
];
const names = ['workout_session', 'workout_exercise', 'workout_set'];
function canonical(input) {
  const map = new Map();
  for (const row of input.tables.workout_exercise) {
    if (['movement', 'second', 'h-z', 'h-a'].includes(row.id)) continue;
    assert.match(row.id, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i);
    map.set(row.id, 'generated-' + map.size);
  }
  return JSON.parse(
    JSON.stringify(input, (k, v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v)),
  );
}
async function sample([label, command, setup = '', failRead = false], invoke) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const m of MIGRATION_REGISTRY) {
    for (const s of m.statements) sql.exec(s);
    sql.exec('PRAGMA user_version=' + m.version);
  }
  const db = new NativeDatabase('healthmate_fixture', 'aaaaaaaaaaaaaaa');
  db.db = {
    execute: async (s) => sql.exec(s),
    query: async (s, v) => ({ values: sql.prepare(s).all(...v) }),
    run: async (s, v) => sql.prepare(s).run(...v),
    executeSet: async (a) => {
      for (const s of a) sql.prepare(s.statement).run(...s.values);
    },
  };
  let guards = 0,
    pending = 0;
  db.scheduleWorkspace = async (b) => {
    if (b) guards++;
    else pending++;
  };
  await prepareWorkspace(db);
  sql.exec(base);
  if (setup) sql.exec(setup);
  guards = 0;
  pending = 0;
  const inj = Injector.create({
    providers: [
      { provide: Database, useValue: db },
      { provide: ExercisePlaceRepository, useValue: {} },
    ],
  });
  const repo = runInInjectionContext(inj, () => new WorkoutRepository());
  if (failRead)
    repo[command.op === 'replaceMovement' ? 'getSession' : 'getWorkoutExercise'] = async () => {
      throw Error('Read failed after commit');
    };
  const version = () => sql.prepare('SELECT change_version AS v FROM sync_workspace').get().v;
  const before = version();
  let value = null,
    error = null;
  try {
    value = (await invoke(repo, command)) ?? null;
  } catch (e) {
    error = /FOREIGN KEY constraint failed/i.test(e.message) ? 'foreign key' : e.message;
  }
  const tables = Object.fromEntries(
    names.map((n) => [n, sql.prepare('SELECT * FROM ' + n + ' ORDER BY rowid').all()]),
  );
  const expected = canonical({ value, error, guards, pending, delta: version() - before, tables });
  sql.close();
  return { label, command, setup, failRead, expected };
}
async function runCases(cases, invoke, label) {
  const values = [];
  for (const c of cases) values.push(await sample(c, invoke));
  if (process.argv[2] === '--cases') process.stdout.write(JSON.stringify({ base, cases: values }));
  else {
    const actual = JSON.parse(fs.readFileSync(0, 'utf8'));
    assert.equal(actual.length, values.length);
    values.forEach((v, i) => assert.deepEqual(canonical(actual[i]), v.expected, v.label));
    console.log(values.length + ' ' + label + ' contracts matched');
  }
}
module.exports = { runCases };
if (require.main === module) {
  runCases(
    cases,
    (repo, command) =>
      command.op === 'replaceMovement'
        ? repo.replaceMovement(command.id, command.replacement, command.atPlace)
        : repo.addExerciseToSession(command.sessionId, command.exerciseId, command.sortOrder),
    'workout movement',
  ).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
