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
const root = path.resolve(__dirname, '../../../../../..');
const core = path.join(root, 'src/app/core');
const { Database } = require(path.join(core, 'services/database/database.ts'));
const { NativeDatabase } = require(path.join(core, 'services/database/native-database.ts'));
const { MIGRATION_REGISTRY } = require(path.join(core, 'services/database/migrations.ts'));
const { prepareWorkspace } = require(path.join(core, 'account/workspace-snapshot.ts'));
const { ExerciseRepository } = require(path.join(core, 'repositories/exercise.repository.ts'));
const { ExercisePlaceRepository } = require(
  path.join(core, 'repositories/exercise-place.repository.ts'),
);
const repoFile = 'src/app/core/repositories/training-plan.repository.ts';
const source = execFileSync(
  'git',
  [
    '-C',
    process.env.FITNESS_PLANS_ORACLE_REPO || root,
    'show',
    'a34dd49b47155fed009bf853db052819faef74fb:' + repoFile,
  ],
  { encoding: 'utf8' },
);
const pinned = new Module(path.join(root, repoFile), module);
pinned.filename = pinned.id;
pinned.paths = Module._nodeModulePaths(path.dirname(pinned.id));
pinned._compile(
  ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText,
  pinned.id,
);
const { TrainingPlanRepository } = pinned.exports;
const base =
  fs.readFileSync(
    path.join(root, 'crates/healthmate-capacitor/tests/workout_start_fixture.sql'),
    'utf8',
  ) +
  "INSERT INTO training_plan(id,name,type,frequency,is_active,source) VALUES('p2','Nâng cao','ppl',5,0,'preset'),('c1','Của tôi','full_body',3,0,'custom'),('a1','Máy gợi ý','ai_custom',2,0,'ai');";
const list = { op: 'fitnessPlans' },
  schedule = { op: 'fitnessFinderSchedule' };
const writeSchedule = { op: 'saveFitnessFinderSchedule', weekdays: [3, 1, 3], minutes: 45 };
const activate = { op: 'activateFitnessPlan', id: 'p2' };
const stored = (v) =>
  "INSERT INTO workout_preference(key,value,updated_at) VALUES('fitness_finder_schedule','" +
  v +
  "','2025-01-01')";
const active =
  "INSERT INTO workout_session(id,date,mode,status,started_at,created_at) VALUES('active','2025-02-03','free','active','2025-02-03','2025-02-03')";
const exercise = {
  exerciseId: 'push-up',
  sets: 2.5,
  repsMin: 6.5,
  repsMax: 3,
  restSeconds: 50.5,
  notes: 'Giữ vai',
};
const days = [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek, index) => ({
  dayOfWeek,
  name: 'Buổi ' + dayOfWeek,
  isRestDay: index > 1,
  exercises: index > 1 ? [] : [{ ...exercise, exerciseId: index ? 'side-plank' : 'push-up' }],
}));
const draft = { name: '  Giáo án mới  ', description: 'Tùy chỉnh', days };
const personal = { op: 'saveFitnessPlan', sourceId: 'plan', draft };
const ai = { op: 'createFitnessAiPlan', expectedActiveId: 'plan', draft };
const ready =
  "INSERT INTO app_config(key,value) VALUES('fitness_seed_version','2.0.0') ON CONFLICT(key) DO UPDATE SET value=excluded.value;";
const cases = [
  [
    'choose valid workout place',
    { op: 'setFitnessDefaultPlace', id: 'ed35d641-b355-493a-ad5f-6e055a6d0708' },
  ],
  ['reject unknown workout place', { op: 'setFitnessDefaultPlace', id: 'unknown' }],
  ['seeded list and active days', list],
  ['no active plan', list, 'UPDATE training_plan SET is_active=0'],
  ['manual detail', { op: 'fitnessPlanDays', id: 'plan' }],
  ['missing detail', { op: 'fitnessPlanDays', id: 'missing' }],
  ['no saved schedule', schedule],
  ['invalid JSON', schedule, stored('wrong')],
  ['empty weekdays', schedule, stored('{"weekdays":[],"minutes":30}')],
  ['deduplicated weekdays', schedule, stored('{"weekdays":[0,5,0,1],"minutes":45}')],
  ['integral JSON decimals', schedule, stored('{"weekdays":[1.0,5],"minutes":45.0}')],
  ['negative minutes', schedule, stored('{"weekdays":[2],"minutes":-1}')],
  ['invalid weekday', schedule, stored('{"weekdays":[7],"minutes":30}')],
  ['save ordered schedule', writeSchedule],
  ['save exact schedule again', writeSchedule, stored('{"weekdays":[3,1,3],"minutes":45}')],
  ['choose with no precondition', activate],
  ['choose with expected', { ...activate, expectedActiveId: 'plan' }],
  [
    'choose from empty',
    { ...activate, expectedActiveId: null },
    'UPDATE training_plan SET is_active=0',
  ],
  ['stale empty baseline', { ...activate, expectedActiveId: null }],
  ['stale selected baseline', { ...activate, expectedActiveId: 'c1' }],
  ['unknown plan', { ...activate, id: 'missing' }],
  ['ongoing session', activate, active],
  ['current selection', { ...activate, id: 'plan' }],
  [
    'trigger rollback',
    activate,
    "CREATE TRIGGER refuse BEFORE UPDATE ON training_plan WHEN new.id='p2' BEGIN SELECT RAISE(ABORT,'refused'); END;",
  ],
  ['copy active preset', personal],
  [
    'reuse custom ID and existing weekday IDs',
    personal,
    "UPDATE training_plan SET source='custom' WHERE id='plan'",
  ],
  ['copy reviewed preset', { ...personal, sourceId: 'p2', expectedActiveId: 'plan' }],
  ['stale preview', { ...personal, expectedActiveId: null }],
  ['stale editor', { ...personal, sourceId: 'p2' }],
  ['editor source missing', { ...personal, sourceId: 'missing' }],
  ['trim BOM', { ...personal, draft: { ...draft, name: '\uFEFFGiữ gốc\uFEFF' } }],
  ['preserve next-line control', { ...personal, draft: { ...draft, name: '\u0085Tên\u0085' } }],
  ['80 UTF-16 units', { ...personal, draft: { ...draft, name: '🏃'.repeat(40) } }],
  ['over 80 UTF-16 units', { ...personal, draft: { ...draft, name: '🏃'.repeat(41) } }],
  ['blank plan name', { ...personal, draft: { ...draft, name: ' \uFEFF ' } }],
  ['needs seven days', { ...personal, draft: { ...draft, days: days.slice(0, 6) } }],
  ['duplicate weekday', { ...personal, draft: { ...draft, days: [days[1], ...days.slice(1)] } }],
  [
    'no training days',
    { ...personal, draft: { ...draft, days: days.map((d) => ({ ...d, isRestDay: true })) } },
  ],
  [
    'empty training day',
    { ...personal, draft: { ...draft, days: [{ ...days[0], exercises: [] }, ...days.slice(1)] } },
  ],
  [
    'duplicate exercise',
    {
      ...personal,
      draft: {
        ...draft,
        days: [{ ...days[0], exercises: [exercise, exercise] }, ...days.slice(1)],
      },
    },
  ],
  ['in-progress workout when saving', personal, active],
  [
    'rollback personal plan after child failure',
    personal,
    "CREATE TRIGGER fail BEFORE INSERT ON planned_exercise BEGIN SELECT RAISE(ABORT,'rejected item'); END;",
  ],
  ['accept AI', ai, ready],
  [
    'AI skips an unknown exercise and keeps original sort index',
    {
      ...ai,
      draft: {
        ...draft,
        days: [
          { ...days[0], exercises: [{ ...exercise, exerciseId: 'missing' }, exercise] },
          ...days.slice(1),
        ],
      },
    },
    ready,
  ],
  ['AI requires two valid days', { ...ai, draft: { ...draft, days: [days[0]] } }, ready],
  ['AI stale selection', { ...ai, expectedActiveId: null }, ready],
  ['AI rejects active workout', ai, ready + active],
  [
    'AI selection changes and proposal has fewer than two days',
    { ...ai, expectedActiveId: null, draft: { ...draft, days: [days[0]] } },
    ready,
  ],
  [
    'AI normalizes signed weekdays',
    {
      ...ai,
      draft: {
        ...draft,
        days: [
          { ...days[0], dayOfWeek: -1 },
          { ...days[1], dayOfWeek: 9.25 },
        ],
      },
    },
    ready,
  ],
  [
    'AI summary missing after the commit',
    ai,
    ready +
      "CREATE TRIGGER vanish AFTER UPDATE OF is_active ON training_plan WHEN NEW.source='ai' AND NEW.is_active=1 BEGIN DELETE FROM training_plan WHERE id=NEW.id; END;",
  ],
  [
    'AI leaves rest day empty',
    {
      ...ai,
      draft: {
        ...draft,
        days: days.map((d) => (d.isRestDay ? { ...d, exercises: [exercise] } : d)),
      },
    },
    ready,
  ],
  [
    'rollback AI on insert failure',
    ai,
    ready +
      "CREATE TRIGGER fail BEFORE INSERT ON planned_exercise BEGIN SELECT RAISE(ABORT,'rejected item'); END;",
  ],
];
const tables = ['training_plan', 'training_plan_day', 'planned_exercise', 'workout_preference'];
async function sample([label, cmd, setup = '']) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const migration of MIGRATION_REGISTRY) {
    for (const statement of migration.statements) sql.exec(statement);
    sql.exec('PRAGMA user_version=' + migration.version);
  }
  const db = new NativeDatabase('healthmate_fixture', 'aaaaaaaaaaaaaaa');
  db.db = {
    execute: async (q) => sql.exec(q),
    query: async (q, params) => ({ values: sql.prepare(q).all(...params) }),
    run: async (q, params) => sql.prepare(q).run(...params),
    executeSet: async (rows) => {
      for (const row of rows) sql.prepare(row.statement).run(...row.values);
    },
  };
  let guards = 0,
    pending = 0;
  db.scheduleWorkspace = async (before) => {
    if (before) guards++;
    else pending++;
  };
  await prepareWorkspace(db);
  sql.exec(base);
  if (setup) sql.exec(setup);
  guards = pending = 0;
  const injector = Injector.create({
    providers: [{ provide: Database, useValue: db }, ExerciseRepository],
  });
  const repo = runInInjectionContext(injector, () => new TrainingPlanRepository());
  const places = runInInjectionContext(injector, () => new ExercisePlaceRepository());
  const version = () => sql.prepare('SELECT change_version AS v FROM sync_workspace').get().v;
  const before = version();
  let value = null,
    error = null;
  try {
    switch (cmd.op) {
      case 'setFitnessDefaultPlace':
        await places.setDefaultId(cmd.id);
        break;
      case 'fitnessPlans':
        value = { plans: await repo.listPlans(), activePlan: await repo.getActivePlan() };
        break;
      case 'fitnessPlanDays':
        value = await repo.getPlanDays(cmd.id);
        break;
      case 'fitnessFinderSchedule':
        value = await repo.getFinderSchedule();
        break;
      case 'saveFitnessFinderSchedule':
        await repo.saveFinderSchedule(cmd.weekdays, cmd.minutes);
        break;
      case 'activateFitnessPlan':
        await repo.activatePlanById(cmd.id, cmd.expectedActiveId);
        break;
      case 'saveFitnessPlan':
        value = Object.hasOwn(cmd, 'expectedActiveId')
          ? await repo.savePresetPreview(cmd.sourceId, cmd.draft, cmd.expectedActiveId)
          : await repo.savePersonalPlan(cmd.sourceId, cmd.draft);
        break;
      case 'createFitnessAiPlan':
        value = await repo.createAiPlan(cmd.draft, cmd.expectedActiveId);
        break;
      default:
        throw Error('Unrecognized fixture command');
    }
  } catch (e) {
    error = e.message;
  }
  const rows = Object.fromEntries(
    tables.map((t) => [t, sql.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all()]),
  );
  const result = {
    label,
    cmd,
    setup,
    expected: { value, error, guards, pending, delta: version() - before, tables: rows },
  };
  sql.close();
  return result;
}
function normalize(v) {
  const generated = new Map();
  for (const t of tables.slice(0, 3))
    for (const row of v.tables[t]) {
      if (/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(row.id)) {
        generated.set(row.id, 'new-' + generated.size);
      }
    }
  return JSON.parse(
    JSON.stringify(v, (_, x) =>
      typeof x === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(x)
        ? 'SQL clock'
        : (generated.get(x) ?? x),
    ),
  );
}
(async () => {
  const rows = [];
  for (const c of cases) rows.push(await sample(c));
  if (process.argv.includes('--cases')) process.stdout.write(JSON.stringify({ base, cases: rows }));
  else {
    const actual = JSON.parse(fs.readFileSync(0, 'utf8'));
    assert.equal(actual.length, rows.length);
    rows.forEach((r, i) => assert.deepEqual(normalize(actual[i]), normalize(r.expected), r.label));
    console.log(rows.length + ' fitness plan contracts matched');
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
