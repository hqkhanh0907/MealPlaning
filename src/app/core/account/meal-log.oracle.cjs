const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext } = require('@angular/core');
const { NativeDatabase } = require('../services/database/native-database.ts');
const { Database } = require('../services/database/database.ts');
const { DayPlanRepository } = require('../repositories/day-plan.repository.ts');
const repo = path.resolve(__dirname, '../../../..');
const clock = (db) => db.prepare("SELECT datetime('now') AS stamp").get().stamp;
const seedTime = '2001-02-03 04:05:06';

function repository(temp) {
  const revision = process.env.MEAL_LOG_ORACLE_REVISION;
  if (!revision) return require('../repositories/planned-dish.repository.ts').PlannedDishRepository;
  const name = 'planned-dish.repository.ts';
  const file = 'src/app/core/repositories/' + name;
  const code = execFileSync('git', ['-C', repo, 'show', revision + ':' + file]);
  fs.mkdirSync(path.dirname(path.join(temp, file)), { recursive: true });
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(temp, 'node_modules'), 'dir');
  fs.copyFileSync(path.join(repo, 'tsconfig.json'), path.join(temp, 'tsconfig.json'));
  for (const group of ['services', 'models', 'utils']) {
    fs.symlinkSync(
      path.join(repo, 'src/app/core', group),
      path.join(temp, 'src/app/core', group),
      'dir',
    );
  }
  for (const neighbor of ['day-plan.repository.ts', 'dish-per-serving.sql.ts']) {
    const location = path.join('src/app/core/repositories', neighbor);
    fs.symlinkSync(path.join(repo, location), path.join(temp, location));
  }
  fs.writeFileSync(path.join(temp, file), code);
  return require(path.join(temp, file)).PlannedDishRepository;
}

async function evaluate(temp) {
  const sql = new DatabaseSync(process.argv[2]);
  sql.exec('PRAGMA foreign_keys=ON');
  const db = new NativeDatabase('healthmate_fixture', 'aaaaaaaaaaaaaaa');
  db.db = {
    execute: async (statement) => sql.exec(statement),
    query: async (statement, values) => ({ values: sql.prepare(statement).all(...values) }),
    run: async (statement, values) => sql.prepare(statement).run(...values),
  };
  let guards = 0;
  let scheduled = 0;
  db.scheduleWorkspace = async (guard) => (guard ? guards++ : scheduled++);
  const injector = Injector.create({
    providers: [
      { provide: Database, useValue: db },
      { provide: DayPlanRepository, useValue: {} },
    ],
  });
  const Source = repository(temp);
  const legacy = runInInjectionContext(injector, () => new Source());
  const results = [];
  const change = () =>
    sql.prepare('SELECT change_version AS v FROM sync_workspace WHERE id=1').get().v;
  for (const step of JSON.parse(fs.readFileSync(0, 'utf8'))) {
    if (step.sql) sql.exec(step.sql);
    const command = step.command;
    if (!command) continue;
    guards = 0;
    scheduled = 0;
    const before = change(),
      start = clock(sql);
    const row = () => sql.prepare('SELECT * FROM planned_dish WHERE id=?').get(command.id) ?? null;
    const previous = row();
    let error = null;
    try {
      const value = await legacy[command.op](command.id, command.servings);
      assert.equal(value, undefined);
    } catch (reason) {
      error = reason.message;
      if (/constraint failed/i.test(error)) error = 'constraint';
    }
    const current = row();
    if (current?.completed_at && current.completed_at !== seedTime) {
      if (previous?.completed_at) assert.equal(current.completed_at, previous.completed_at);
      else assert.ok(current.completed_at >= start && current.completed_at <= clock(sql));
      current.completed_at = 'sqlite-now';
    }
    results.push({ row: current, delta: change() - before, guards, scheduled, error });
  }
  sql.close();
  process.stdout.write(JSON.stringify(results));
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-meal-oracle-'));
evaluate(temp)
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(temp, { recursive: true, force: true }));
