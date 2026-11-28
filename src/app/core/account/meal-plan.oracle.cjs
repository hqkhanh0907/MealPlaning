const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Module } = require('node:module');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
require('tsx/cjs');
require('@angular/compiler');
const ts = require('typescript');
const { Injector, runInInjectionContext } = require('@angular/core');
const { Database } = require('../services/database/database.ts');
const { NativeDatabase } = require('../services/database/native-database.ts');
const { NATIVE_CALENDAR_READ } = require('./calendar-read.ts');

function loadSource(name, dependencies = {}) {
  const revision = process.env.MEAL_PLAN_ORACLE_REVISION;
  const root = path.resolve(__dirname, '../../../..');
  const filename = 'src/app/core/repositories/' + name + '.ts';
  if (!revision) return require(path.join(root, filename));
  const source = execFileSync('git', ['-C', root, 'show', revision + ':' + filename], {
    encoding: 'utf8',
  });
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      experimentalDecorators: true,
    },
  });
  const pinned = new Module(path.join(root, filename), module);
  pinned.filename = pinned.id;
  pinned.paths = Module._nodeModulePaths(path.dirname(pinned.filename));
  const resolve = pinned.require.bind(pinned);
  pinned.require = (id) => dependencies[id] ?? resolve(id);
  pinned._compile(compiled.outputText, pinned.filename);
  return pinned.exports;
}

function snapshot(db) {
  const all = (table) => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();
  return { days: all('day_plan'), slots: all('meal_slot'), dishes: all('planned_dish') };
}

function canonical(history) {
  const ids = new Map();
  const counters = { days: 0, slots: 0, dishes: 0 };
  const stamps = new Map();
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
  const replaceId = (s) => s.replace(/[\da-f-]{36}/gi, (id) => ids.get(id) ?? id);
  return history.map(({ state, result, low, high, ...rest }) => {
    for (const table of Object.keys(counters)) {
      for (const row of state[table]) {
        if (row.id.startsWith('fixture-')) continue;
        assert.match(row.id, uuid);
        if (!ids.has(row.id)) ids.set(row.id, table + ':' + ++counters[table]);
        if (!stamps.has(row.id)) {
          assert.match(row.created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
          assert.ok(
            row.created_at >= low && row.created_at <= high,
            JSON.stringify([row, low, high]),
          );
          stamps.set(row.id, row.created_at);
        }
        assert.equal(row.created_at, stamps.get(row.id));
      }
    }
    const norm = (obj) =>
      JSON.parse(
        JSON.stringify(obj, function (k, v) {
          if (k === 'created_at' && stamps.has(this.id)) {
            assert.equal(v, stamps.get(this.id));
            return 'sqlite-now';
          }
          return typeof v === 'string' ? replaceId(v) : v;
        }),
      );
    return norm({ state, result, ...rest });
  });
}

async function main() {
  const sql = new DatabaseSync(process.argv[2]);
  sql.exec('PRAGMA foreign_keys=ON');
  const db = new NativeDatabase('healthmate_oracle', 'aaaaaaaaaaaaaaa');
  db.db = {
    execute: async (statement) => sql.exec(statement),
    query: async (statement, args) => ({ values: sql.prepare(statement).all(...args) }),
    run: async (statement, args) => sql.prepare(statement).run(...args),
  };
  let guards = 0,
    scheduled = 0;
  db.scheduleWorkspace = async (guard) => (guard ? guards++ : scheduled++);
  const days = loadSource('day-plan.repository');
  const meals = loadSource('planned-dish.repository', { './day-plan.repository': days });
  const injector = Injector.create({
    providers: [
      { provide: Database, useValue: db },
      { provide: NATIVE_CALENDAR_READ, useValue: async () => null },
      { provide: days.DayPlanRepository, useClass: days.DayPlanRepository },
    ],
  });
  const day = injector.get(days.DayPlanRepository);
  if (process.argv[3] === '--read-day') {
    const value = await day.getOrCreateForDate(process.argv[4]);
    sql.close();
    process.stdout.write(JSON.stringify({ value, guards, scheduled }));
    return;
  }
  const { steps, native } = JSON.parse(fs.readFileSync(0, 'utf8'));
  const planned = runInInjectionContext(injector, () => new meals.PlannedDishRepository());
  const history = [];
  const clock = () => sql.prepare("SELECT datetime('now') AS t").get().t;
  const version = () => sql.prepare('SELECT change_version AS v FROM sync_workspace').get().v;
  for (const step of steps) {
    if (step.sql) sql.exec(step.sql);
    const low = clock(),
      before = version();
    guards = 0;
    scheduled = 0;
    const c = step.command;
    let result;
    try {
      if (c.op === 'getOrCreateDay') result = await day.getOrCreateForDate(c.date);
      if (c.op === 'addToSlot') result = await planned.addToSlot(c.slotId, c.dishId, c.servings);
      if (c.op === 'addAtDate')
        result = await planned.addToDateMealType(c.date, c.mealType, c.dishId, c.servings);
      if (c.op === 'outerFailure')
        await db.withTransaction(async () => {
          await planned.addToDateMealType(c.date, c.mealType, c.dishId, c.servings);
          throw Error('late fixture');
        });
    } catch (e) {
      result = { error: /constraint failed/i.test(e.message) ? 'constraint' : e.message };
    }
    history.push({
      state: snapshot(sql),
      result,
      low,
      high: clock(),
      delta: version() - before,
      guards,
      scheduled,
    });
  }
  sql.close();
  const old = canonical(history),
    next = canonical(native);
  assert.equal(old.length, next.length);
  for (let i = 0; i < old.length; i++) assert.deepEqual(next[i], old[i], steps[i].label);
  console.log(old.length + ' meal planning scenarios matched');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
