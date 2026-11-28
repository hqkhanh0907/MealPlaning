const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { Module, createRequire } = require('node:module');
const { resolve, dirname } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const root = resolve(__dirname, '../../..');
const app = createRequire(resolve(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const { Injector, runInInjectionContext } = app('@angular/core');
const { Database } = app('./src/app/core/services/database/database.ts');
const { NativeDatabase } = app('./src/app/core/services/database/native-database.ts');
const { NATIVE_CALENDAR_READ } = app('./src/app/core/account/calendar-read.ts');

function original(name, dependencies = {}) {
  const file = 'src/app/core/repositories/' + name + '.ts';
  const revision =
    process.argv[3] === '--copy-native' ? null : process.env.MEAL_EDIT_ORACLE_REVISION;
  if (!revision) return app('./' + file);
  const ts = app('typescript');
  const source = execFileSync('git', ['-C', root, 'show', revision + ':' + file], {
    encoding: 'utf8',
  });
  const m = new Module(resolve(root, file), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(dirname(m.filename));
  const load = m.require.bind(m);
  m.require = (id) => dependencies[id] ?? load(id);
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

async function main() {
  const sql = new DatabaseSync(process.argv[2]);
  sql.exec('PRAGMA foreign_keys=ON');
  const db = new NativeDatabase('healthmate_fixture', 'aaaaaaaaaaaaaaa');
  db.db = {
    execute: async (s) => sql.exec(s),
    query: async (s, v) => ({ values: sql.prepare(s).all(...v) }),
    run: async (s, v) => sql.prepare(s).run(...v.map((x) => (x === undefined ? null : x))),
  };
  let guards = 0,
    pending = 0;
  db.scheduleWorkspace = async (g) => (g ? guards++ : pending++);
  const native = process.argv[3] === '--copy-native';
  const calls = [];
  const accountProviders = [];
  if (native) {
    app('@capacitor/core').Capacitor.getPlatform = () => 'android';
    const { AccountSession } = app('./src/app/core/account/account-session.ts');
    const { MealLogData, MEAL_LOG_PORT } = app('./src/app/core/account/meal-log-data.ts');
    const owner = { id: 'aaaaaaaaaaaaaaa' };
    const bound = { ownerId: owner.id, generation: 'fixture', reason: '' };
    accountProviders.push(
      MealLogData,
      {
        provide: AccountSession,
        useValue: {
          current: () => owner,
          dataBinding: () => 'fixture',
          nativeGeneration: () => 'fixture',
        },
      },
      {
        provide: MEAL_LOG_PORT,
        useValue: {
          binding: async () => bound,
          apply: async ({ command }) => {
            calls.push(command.op);
            const output = execFileSync(
              process.env.MEAL_COPY_RUNNER,
              ['--exact', 'dispatch_fixture_command', '--ignored', '--nocapture'],
              {
                env: {
                  ...process.env,
                  MEAL_COPY_DIR: dirname(process.argv[2]),
                  MEAL_COPY_COMMAND: JSON.stringify(command),
                },
                encoding: 'utf8',
              },
            );
            const reply = JSON.parse(
              output
                .split('\n')
                .find((line) => line.startsWith('REPLY '))
                .slice(6),
            );
            guards += reply.guards;
            if (reply.error) throw Error(reply.error);
            if (reply.result.changed) pending++;
            return { ...bound, value: reply.result.value };
          },
        },
      },
    );
  }
  const day = original('day-plan.repository');
  const dish = original('planned-dish.repository', { './day-plan.repository': day });
  const injector = Injector.create({
    providers: [
      ...accountProviders,
      { provide: Database, useValue: db },
      { provide: NATIVE_CALENDAR_READ, useValue: async () => null },
      { provide: day.DayPlanRepository, useClass: day.DayPlanRepository },
    ],
  });
  const repo = runInInjectionContext(injector, () => new dish.PlannedDishRepository());
  const rows = () => sql.prepare('SELECT * FROM planned_dish ORDER BY rowid').all();
  const version = () => sql.prepare('SELECT change_version AS v FROM sync_workspace').get().v;
  if (native || process.argv[3] === '--copy-reference') {
    const generated = new Map();
    const samples = [];
    function stable(key, value) {
      if (typeof value !== 'string') return value;
      if (/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value)) {
        if (!generated.has(value)) generated.set(value, 'generated-' + generated.size);
        return generated.get(value);
      }
      if (key === 'created_at' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value))
        return 'sqlite-now';
      return value;
    }
    async function round(name, target, invoke, check) {
      const before = version();
      guards = 0;
      pending = 0;
      let result, error;
      try {
        result = await invoke();
      } catch (e) {
        error = e.message;
      }
      const stored = sql
        .prepare(
          'SELECT p.*,s.meal_type FROM planned_dish p JOIN meal_slot s ON s.id=p.meal_slot_id JOIN day_plan d ON d.id=s.day_plan_id WHERE d.date=? ORDER BY s.position,p.sort_order,p.created_at,p.rowid',
        )
        .all(target);
      check({ result, error, stored, delta: version() - before, guards, pending });
      const tables = ['day_plan', 'meal_slot', 'planned_dish'].map((table) =>
        sql.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all(),
      );
      samples.push(
        JSON.parse(
          JSON.stringify(
            { name, tables, result, error, guards, pending, delta: version() - before },
            stable,
          ),
        ),
      );
      return name;
    }
    const passed = [];
    passed.push(
      await round(
        'copy absent source',
        '2026-01-20',
        () => repo.copyToDate('missing', '2026-01-20', 'lunch'),
        (r) => {
          assert.equal(r.error, "planned_dish 'missing' not found");
          assert.equal(r.guards, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    passed.push(
      await round(
        'single new day',
        '2026-01-20',
        () => repo.copyToDate('logged', '2026-01-20', 'lunch'),
        (r) => {
          assert.equal(r.guards, 2);
          assert.equal(r.pending, 2);
          assert.equal(r.delta, 6);
          assert.notEqual(r.result.id, 'logged');
          assert.equal(r.result.servings, 1.5);
          assert.equal(r.result.is_completed, 0);
          for (const f of ['completed_at', 'calories', 'protein', 'carbs', 'fat', 'fiber'])
            assert.equal(r.result[f], null);
        },
      ),
    );
    passed.push(
      await round(
        'copy occupied day',
        '2026-01-20',
        () => repo.copyDayIntoEmpty('2026-01-05', '2026-01-20'),
        (r) => {
          assert.equal(r.result, 0);
          assert.equal(r.guards, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    passed.push(
      await round(
        'missing source day',
        '2026-01-21',
        () => repo.copyDayIntoEmpty('absent', '2026-01-21'),
        (r) => {
          assert.equal(r.result, 0);
          assert.equal(r.guards, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    passed.push(
      await round(
        'empty replacement',
        '2026-01-05',
        () => repo.replaceDatePlan('2026-01-05', []),
        (r) => {
          assert.equal(r.result, 0);
          assert.equal(r.guards, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    const prior = rows();
    passed.push(
      await round(
        'incomplete target during replacement',
        '2026-01-05',
        () =>
          repo.replaceDatePlan('2026-01-05', [
            { mealType: 'breakfast', dishId: 'dish', servings: 1 },
            { mealType: 'snack', dishId: 'dish', servings: 1 },
          ]),
        (r) => {
          assert.equal(r.error, "meal_slot for date '2026-01-05' / meal_type 'snack' missing");
          assert.deepEqual(rows(), prior);
          assert.equal(r.guards, 1);
          assert.equal(r.pending, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    sql.exec(
      "CREATE TRIGGER fail_last BEFORE INSERT ON planned_dish WHEN NEW.servings=19 BEGIN SELECT RAISE(ABORT,'late replacement'); END",
    );
    passed.push(
      await round(
        'rollback entire replacement',
        '2026-01-05',
        () =>
          repo.replaceDatePlan('2026-01-05', [
            { mealType: 'breakfast', dishId: 'dish', servings: 1 },
            { mealType: 'lunch', dishId: 'dish', servings: 19 },
          ]),
        (r) => {
          assert.equal(r.error, 'late replacement');
          assert.deepEqual(rows(), prior);
          assert.equal(r.pending, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    sql.exec('DROP TRIGGER fail_last');
    passed.push(
      await round(
        'replace keeps existing logs',
        '2026-01-05',
        () =>
          repo.replaceDatePlan('2026-01-05', [
            { mealType: 'breakfast', dishId: 'dish', servings: 1.25 },
          ]),
        (r) => {
          assert.equal(r.result, 1);
          assert.equal(r.guards, 1);
          assert.equal(r.pending, 1);
          assert.equal(r.stored.length, 2);
          assert.equal(r.stored[0].id, 'logged');
          assert.equal(r.stored[0].fiber, null);
          assert.equal(r.stored[1].sort_order, 1);
        },
      ),
    );
    passed.push(
      await round(
        'week read-through overlapping dates',
        '2026-01-12',
        () => repo.copyPreviousWeek('2026-01-06', '2026-01-05'),
        (r) => {
          assert.deepEqual(r.result, { copiedCount: 14, daysAffected: 7 });
          assert.equal(r.guards, 1);
          assert.equal(r.pending, 1);
          assert.equal(r.stored.length, 2);
          assert.ok(r.stored.every((x) => x.is_completed === 0 && x.completed_at === null));
        },
      ),
    );
    sql.exec(
      "INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings) VALUES('extra-lunch','t','dish',1.75); INSERT INTO day_plan(id,date,target_calories,target_protein) VALUES('partial','2026-03-10',0,0); INSERT INTO meal_slot(id,day_plan_id,meal_type,position) VALUES('partial-s','partial','breakfast',0)",
    );
    passed.push(
      await round(
        'copy skips meals with missing target slots',
        '2026-03-10',
        () => repo.copyDayIntoEmpty('2026-01-05', '2026-03-10'),
        (r) => {
          assert.equal(r.result, 2);
          assert.equal(r.stored.length, 2);
          assert.equal(r.delta, 2);
          assert.ok(r.stored.every((x) => x.meal_type === 'breakfast' && x.is_completed === 0));
          assert.equal(
            sql.prepare("SELECT count(*) AS n FROM meal_slot WHERE day_plan_id='partial'").get().n,
            1,
          );
        },
      ),
    );
    sql.exec(
      "CREATE TRIGGER refuse_copy BEFORE INSERT ON planned_dish WHEN (SELECT d.date FROM meal_slot s JOIN day_plan d ON d.id=s.day_plan_id WHERE s.id=NEW.meal_slot_id)='2026-04-12' BEGIN SELECT RAISE(ABORT,'late copy'); END",
    );
    passed.push(
      await round(
        'whole week rolls back late failure',
        '2026-04-12',
        () => repo.copyPreviousWeek('2026-04-06', '2026-01-05'),
        (r) => {
          assert.equal(r.error, 'late copy');
          assert.equal(r.guards, 1);
          assert.equal(r.pending, 0);
          assert.equal(r.delta, 0);
          assert.equal(
            sql
              .prepare(
                "SELECT count(*) AS n FROM day_plan WHERE date BETWEEN '2026-04-06' AND '2026-04-12'",
              )
              .get().n,
            0,
          );
        },
      ),
    );
    passed.push(
      await round(
        'single copy keeps earlier day commit on failure',
        '2026-04-12',
        () => repo.copyToDate('logged', '2026-04-12', 'breakfast'),
        (r) => {
          assert.equal(r.error, 'late copy');
          assert.equal(r.guards, 2);
          assert.equal(r.pending, 1);
          assert.equal(r.delta, 5);
          assert.equal(r.stored.length, 0);
          assert.equal(
            sql
              .prepare(
                "SELECT count(*) AS n FROM meal_slot s JOIN day_plan d ON d.id=s.day_plan_id WHERE d.date='2026-04-12'",
              )
              .get().n,
            4,
          );
        },
      ),
    );
    passed.push(
      await round(
        'invalid week fails before any guard',
        '2026-04-12',
        () => repo.copyPreviousWeek('not-a-date', '2026-01-05'),
        (r) => {
          assert.equal(r.error, 'Invalid week start date');
          assert.equal(r.guards, 0);
          assert.equal(r.pending, 0);
          assert.equal(r.delta, 0);
        },
      ),
    );
    assert.equal(passed.length, 13);
    if (native) {
      for (const op of [
        'getCopySource',
        'copyDayIntoEmpty',
        'copyPreviousWeek',
        'replaceDatePlan',
      ]) {
        assert.ok(calls.includes(op), 'Android repository never called ' + op);
      }
    }
    process.stdout.write(JSON.stringify(samples));
    sql.close();
    return;
  }
  const { steps, native: expected } = JSON.parse(readFileSync(0, 'utf8'));
  const history = [];
  for (const step of steps) {
    if (step.sql) sql.exec(step.sql);
    const before = version();
    guards = 0;
    pending = 0;
    const cmd = step.command;
    let value = null,
      error = null;
    try {
      if (cmd.op === 'deletePlannedDish') value = await repo.delete(cmd.id);
      if (cmd.op === 'movePlannedDish') await repo.moveToSlot(cmd.id, cmd.slotId);
      if (cmd.op === 'restorePlannedDish') {
        const snapshot = { ...history[step.restoreFrom].value, ...cmd.snapshot };
        value = await repo.restoreDeletedDish(snapshot);
        assert.equal(value, snapshot);
      }
    } catch (e) {
      error = /constraint failed/i.test(e.message) ? 'constraint' : e.message;
    }
    history.push({ value, error, rows: rows(), delta: version() - before, guards, pending });
  }
  assert.equal(expected.length, steps.length);
  history.forEach((entry, i) =>
    assert.deepEqual(JSON.parse(JSON.stringify(entry)), expected[i], steps[i].label),
  );
  sql.close();
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
