const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { execFileSync } = require('node:child_process'),
  { Module } = require('node:module'),
  { DatabaseSync } = require('node:sqlite');
require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext } = require('@angular/core'),
  ts = require('typescript');
const { Database } = require('../services/database/database.ts'),
  { NativeDatabase } = require('../services/database/native-database.ts');
const { MIGRATION_REGISTRY } = require('../services/database/migrations.ts'),
  { prepareWorkspace } = require('./workspace-snapshot.ts');
const root = path.resolve(__dirname, '../../../..'),
  gym = 'ed35d641-b355-493a-ad5f-6e055a6d0708',
  old = process.env.WORKOUT_START_ORACLE_REVISION || '3a62e07b';
const stamp = '2026-11-29T02:04:05.123+07:00',
  draft = {
    exerciseId: 'push-up',
    sets: 3,
    repsMin: 6,
    repsMax: 8,
    restSeconds: 90,
    notes: 'Ấn vai',
  };
const active =
  "INSERT INTO workout_session(id,date,mode,status,started_at,created_at) VALUES('active','2025-03-04','free','active','2025-03-04T03:00:00Z','2025-03-04')";
const equipment = (items, name = 'Phòng tập') =>
  "INSERT OR REPLACE INTO workout_preference(key,value,updated_at) VALUES('fitness_exercise_place:" +
  gym +
  "','" +
  JSON.stringify({ id: gym, name, equipment: items }) +
  "','2025-04-01')";
const seed = fs.readFileSync(
  path.join(root, 'crates/healthmate-capacitor/tests/workout_start_fixture.sql'),
  'utf8',
);
function code(name, overrides = {}) {
  const rel = 'src/app/core/repositories/' + name + '.ts';
  const raw = execFileSync(
    'git',
    ['-C', process.env.WORKOUT_START_ORACLE_REPO || root, 'show', old + ':' + rel],
    { encoding: 'utf8' },
  );
  const m = new Module(path.join(root, rel), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(path.dirname(m.filename));
  const real = m.require.bind(m);
  m.require = (id) => overrides[id] ?? real(id);
  m._compile(
    ts.transpileModule(raw, {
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
const places = code('exercise-place.repository'),
  { WorkoutRepository } = code('workout.repository', { './exercise-place.repository': places });
const free = { op: 'startFreeSession' },
  guided = { op: 'startGuidedSession', dayId: 'guided' };
const composed = { op: 'startComposedSession', exercises: [draft, 'side-plank'] };
const replay = { op: 'replaySession', sourceId: 'history' };
const cases = [
  ['free', free],
  ['free with place', { ...free, placeId: gym }],
  ['existing active', { ...guided, dayId: 'missing' }, active],
  [
    'latest active wins',
    replay,
    active +
      ";INSERT INTO workout_session(id,date,mode,status,started_at,created_at) VALUES('later','2025-03-04','free','active','2025-03-04T06:00:00Z','2025-03-04')",
  ],
  ['empty composed before active', { ...composed, exercises: [] }, active],
  ['new guided', guided],
  ['guided day without movements', { ...guided, dayId: 'empty' }],
  ['rest day', { ...guided, dayId: 'rest' }],
  ['missing day', { ...guided, dayId: 'missing' }],
  ['invalid timestamp ignored by reuse', { ...free, invalidDate: true }, active],
  ['invalid timestamp', { ...free, invalidDate: true }],
  ['invalid timestamp and missing day', { ...guided, dayId: 'missing', invalidDate: true }],
  ['composed mixed amounts', composed],
  ['duplicate motion', { ...composed, exercises: [draft, draft] }],
  ['composed missing exercise', { ...composed, exercises: [draft, 'missing'] }],
  ['replay', replay],
  ['replay null title and no exercises', { ...replay, sourceId: 'null-history' }],
  ['cancelled source', { ...replay, sourceId: 'cancelled' }],
  ['unknown source', { ...replay, sourceId: 'wrong' }],
  ['venue replacing movements', { ...guided, placeId: gym }],
  ['empty equipment blocks replacement', { ...guided, placeId: gym }, equipment([])],
  [
    'duplicate destinations revert',
    { ...composed, placeId: gym, exercises: ['push-up', 'dumbbell-floor-press'] },
  ],
  [
    'stale equipment',
    { ...composed, placeId: gym },
    '',
    { sources: [draft, { exerciseId: 'side-plank' }], after: equipment([]) },
  ],
  [
    'renamed place retains selection',
    { ...composed, exercises: [draft], placeId: gym },
    equipment(['dumbbell', 'mat', 'dumbbell']),
    { sources: [draft], after: equipment(['mat', 'dumbbell'], 'Tên mới') },
  ],
  ['preview and active', { ...composed, placeId: gym }, active, { sources: [draft] }],
  [
    'stale prescription',
    { ...composed, exercises: [draft], placeId: gym },
    '',
    { sources: [{ ...draft, sets: 4 }] },
  ],
  [
    'old preview without prescription',
    { ...composed, exercises: [draft], placeId: gym },
    '',
    { sources: [{ exerciseId: 'push-up' }] },
  ],
  [
    'late trigger rollback',
    guided,
    "CREATE TRIGGER fail_move BEFORE INSERT ON workout_exercise WHEN NEW.exercise_id='side-plank' BEGIN SELECT RAISE(ABORT,'failed movement fixture'); END",
  ],
  ['hydration fails after commit', free, '', { failRead: true }],
  [
    'profile changes after preview',
    { ...composed, exercises: [draft], placeId: gym },
    '',
    {
      sources: [draft],
      after:
        "INSERT INTO user_profile(id,height_cm,weight_kg,birth_date,gender,goal,fitness_level,bmr,tdee,target_calories,target_protein,onboarding_completed) VALUES('profile',170,66,'1980-02-02','male','maintain','beginner',1600,2000,2000,120,1); UPDATE user_profile SET fitness_level='advanced',weight_kg=81 WHERE id='profile'",
    },
  ],
  [
    'unicode equipment and place name',
    { ...composed, exercises: [draft], placeId: gym },
    equipment(['😀', '\uE000', 'dumbbell', 'x'], '\uFEFFNhà riêng\uFEFF'),
    { sources: [draft] },
  ],
  [
    'binary float prescription JSON',
    { ...composed, exercises: [{ ...draft, repsMin: 1e-7, repsMax: 1e20 }], placeId: gym },
    '',
    { sources: [{ ...draft, repsMin: 1e-7, repsMax: 1e20 }] },
  ],
  [
    'empty place uses no replacement rules',
    { ...composed, exercises: [draft], placeId: '' },
    "UPDATE workout_session SET place_id='' WHERE id='history'",
    { sources: [draft] },
  ],
];
function capture(db) {
  return Object.fromEntries(
    ['workout_session', 'workout_exercise', 'workout_set'].map((t) => [
      t,
      db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all(),
    ]),
  );
}
function canonical(entry) {
  const ids = new Map();
  let session = 0,
    movement = 0;
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  for (const row of entry.tables.workout_session) {
    if (['history', 'null-history', 'cancelled', 'active', 'later'].includes(row.id)) continue;
    assert.match(row.id, uuid);
    ids.set(row.id, 'new-session-' + ++session);
    assert.ok(row.created_at >= entry.low && row.created_at <= entry.high);
  }
  for (const row of entry.tables.workout_exercise) {
    if (['h-z', 'h-a'].includes(row.id)) continue;
    const parent = ids.get(row.workout_session_id);
    assert.ok(parent);
    if (row.id.startsWith(row.workout_session_id + ':'))
      ids.set(row.id, parent + row.id.slice(row.workout_session_id.length));
    else {
      assert.match(row.id, uuid);
      ids.set(row.id, 'new-movement-' + ++movement);
    }
  }
  const result = { ...entry };
  delete result.low;
  delete result.high;
  return JSON.parse(
    JSON.stringify(result, function (k, v) {
      if (
        k === 'created_at' &&
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) &&
        typeof this.id === 'string' &&
        ids.has(this.id)
      )
        return 'sqlite-clock';
      return typeof v === 'string' && ids.has(v) ? ids.get(v) : v;
    }),
  );
}
async function main() {
  if (process.argv[2] === '--verify-undo') {
    const sql = new DatabaseSync(process.argv[3]);
    const db = {
      getOne: async (s, v) => sql.prepare(s).get(...v) ?? null,
      execute: async () => {
        throw Error('unexpected undo write');
      },
    };
    const inj = Injector.create({
      providers: [
        { provide: Database, useValue: db },
        { provide: places.ExercisePlaceRepository, useValue: {} },
      ],
    });
    const repo = runInInjectionContext(inj, () => new WorkoutRepository());
    await assert.rejects(() => repo.undoCancel('cancelled'), /another active session exists/);
    assert.equal(
      sql.prepare("SELECT status FROM workout_session WHERE id='cancelled'").get().status,
      'cancelled',
    );
    sql.close();
    return;
  }
  const results = [];
  for (const [label, cmd, setup = '', options = {}] of cases) {
    const sql = new DatabaseSync(':memory:');
    sql.exec('PRAGMA foreign_keys=ON');
    for (const m of MIGRATION_REGISTRY) {
      for (const x of m.statements) sql.exec(x);
      sql.exec('PRAGMA user_version=' + m.version);
    }
    const db = new NativeDatabase('healthmate_fixture', 'aaaaaaaaaaaaaaa');
    let guards = 0,
      pending = 0;
    db.db = {
      execute: async (s) => sql.exec(s),
      query: async (s, v) => ({ values: sql.prepare(s).all(...v) }),
      run: async (s, v) => sql.prepare(s).run(...v),
      executeSet: async (set) => {
        for (const r of set) sql.prepare(r.statement).run(...r.values);
        return { changes: { changes: set.length } };
      },
    };
    db.scheduleWorkspace = async (flag) => (flag ? guards++ : pending++);
    await prepareWorkspace(db);
    sql.exec(seed);
    if (setup) sql.exec(setup);
    guards = 0;
    pending = 0;
    const inj = Injector.create({
      providers: [
        { provide: Database, useValue: db },
        { provide: places.ExercisePlaceRepository, useClass: places.ExercisePlaceRepository },
      ],
    });
    const repo = runInInjectionContext(inj, () => new WorkoutRepository());
    const place = cmd.placeId ?? null,
      now = new Date(cmd.invalidDate ? NaN : stamp);
    const command = {
      ...cmd,
      date: '2026-11-29',
      now: cmd.invalidDate ? null : now.toISOString(),
      placeId: place,
    };
    delete command.invalidDate;
    let preview = null;
    if (options.sources) {
      preview = await repo.previewMovements(options.sources, place);
      command.preview = preview;
    }
    if (options.after) sql.exec(options.after);
    if (options.failRead)
      repo.getSession = async () => {
        throw Error('Read failed after commit');
      };
    const version = () => sql.prepare('SELECT change_version AS n FROM sync_workspace').get().n,
      before = version(),
      clock = () => sql.prepare("SELECT datetime('now') AS n").get().n,
      low = clock();
    let value = null,
      error = null;
    try {
      if (cmd.op === 'startGuidedSession')
        value = await repo.startGuidedSession(cmd.dayId, now, place);
      else if (cmd.op === 'startFreeSession') value = await repo.startFreeSession(now, place);
      else if (cmd.op === 'startComposedSession')
        value = await repo.startComposedSession(cmd.exercises, place, now, preview ?? undefined);
      else value = await repo.replaySession(cmd.sourceId, place, now, preview ?? undefined);
    } catch (e) {
      error = /FOREIGN KEY constraint failed/i.test(e.message) ? 'foreign key' : e.message;
    }
    results.push({
      label,
      command,
      setup,
      options,
      preview,
      expected: canonical({
        value,
        error,
        guards,
        pending,
        delta: version() - before,
        tables: capture(sql),
        low,
        high: clock(),
      }),
    });
    sql.close();
  }
  if (process.argv[2] === '--cases') {
    process.stdout.write(JSON.stringify(results));
    return;
  }
  const native = JSON.parse(fs.readFileSync(0, 'utf8'));
  assert.equal(native.length, results.length);
  results.forEach((ref, i) => {
    assert.deepEqual(
      native[i].preview,
      JSON.parse(JSON.stringify(ref.preview)),
      ref.label + ' preview',
    );
    assert.deepEqual(canonical(native[i].entry), ref.expected, ref.label);
  });
  console.log(results.length + ' workout starts matched');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
