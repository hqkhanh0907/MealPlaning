const { execFileSync } = require('node:child_process');
const { dirname, resolve } = require('node:path');
const { createRequire, Module } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const root = resolve(__dirname, '../../..');
const app = createRequire(resolve(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const ts = app('typescript');
const { Injector, runInInjectionContext } = app('@angular/core');
const { Database } = app('./src/app/core/services/database/database.ts');
const { DayPlanRepository } = app('./src/app/core/repositories/day-plan.repository.ts');
const file = 'src/app/core/repositories/planned-dish.repository.ts';
const raw = execFileSync(
  'git',
  ['-C', process.env.CALENDAR_ORACLE_REPO || root, 'show', 'eec67655:' + file],
  { encoding: 'utf8' },
);
const m = new Module(resolve(root, file), module);
m.filename = m.id;
m.paths = Module._nodeModulePaths(dirname(m.filename));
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

async function main() {
  const db = new DatabaseSync(process.argv[2]);
  db.exec(
    "PRAGMA foreign_keys=ON;INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber,source) VALUES ('bean','Đậu','Khác',113.25,8.5,7.5,3,3.25,'manual');INSERT INTO day_plan(id,date,target_calories,target_protein) VALUES('day','2026-11-29',0,0);INSERT INTO meal_slot(id,day_plan_id,meal_type,position) VALUES('slot','day','lunch',1)",
  );
  const insert = db.prepare(
    "INSERT INTO dish(id,name,type,source,servings) VALUES(?,?,'ingredient_based','custom',2)",
  );
  const link = db.prepare(
    "INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight,sort_order) VALUES(?,?,'bean',137.5,0)",
  );
  const logged = db.prepare(
    "INSERT INTO planned_dish(id,dish_id,meal_slot_id,servings,is_completed,completed_at,calories,protein,carbs,fat,fiber) VALUES(?,?,'slot',1,1,?,100,8,9,1,2)",
  );
  for (let i = 0; i < 34; i++) {
    const id = 'dish-' + String(i).padStart(2, '0');
    insert.run(id, ['Zucchini', 'Áo', 'Bánh'][i % 3] + i);
    link.run('link-' + i, id);
    if (i < 33)
      logged.run(
        'p-' + i,
        id,
        i < 3
          ? '2026-11-29 12:00:00'
          : '2026-10-' + String((i % 28) + 1).padStart(2, '0') + ' 10:00:00',
      );
  }
  logged.run('repeat', 'dish-00', '2026-11-01 07:00:00');
  db.exec(
    "INSERT INTO planned_dish(id,dish_id,meal_slot_id,servings) VALUES('never-logged','dish-33','slot',1)",
  );
  const injector = Injector.create({
    providers: [
      { provide: Database, useValue: { query: async (s, p) => db.prepare(s).all(...p) } },
      { provide: DayPlanRepository, useValue: {} },
    ],
  });
  const repo = runInInjectionContext(injector, () => new m.exports.PlannedDishRepository());
  const result = [];
  for (const limit of [undefined, 20, 2, 0, -1, 1.25]) {
    try {
      result.push({ limit: limit ?? 30, rows: await repo.listRecentLogged(limit) });
    } catch (error) {
      result.push({ limit, error: error.message });
    }
  }
  db.close();
  process.stdout.write(JSON.stringify(result));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
