const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '../../../..');
const app = createRequire(path.join(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const ng = app('@angular/core');
const { Database } = app(path.join(root, 'src/app/core/services/database/database.ts'));
const { MIGRATION_REGISTRY } = app(path.join(root, 'src/app/core/services/database/migrations.ts'));
const { prepareWorkspace } = app(path.join(root, 'src/app/core/account/workspace-snapshot.ts'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-ingredient-original-'));
const repositoryFile = 'src/app/core/repositories/ingredient.repository.ts';
const pinned = process.env.CATALOG_WRITE_ORACLE_REVISION;
function loadRepo() {
  if (!pinned) return app(path.join(root, repositoryFile)).IngredientRepository;
  const contents = execFileSync('git', ['-C', root, 'show', pinned + ':' + repositoryFile]);
  const core = path.join(temp, 'src/app/core');
  fs.mkdirSync(path.join(core, 'repositories'), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(temp, 'node_modules'), 'dir');
  for (const part of ['account', 'models', 'services', 'utils'])
    fs.symlinkSync(path.join(root, 'src/app/core', part), path.join(core, part), 'dir');
  fs.writeFileSync(path.join(temp, repositoryFile), contents);
  fs.writeFileSync(
    path.join(temp, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { experimentalDecorators: true, target: 'ES2022' } }),
  );
  return app(path.join(temp, repositoryFile)).IngredientRepository;
}
const Legacy = loadRepo();
const sqlite = new DatabaseSync(process.argv[2]);
sqlite.exec('PRAGMA foreign_keys=ON');
let attempted = [];
const db = {
  query: async (sql, args = []) => sqlite.prepare(sql).all(...args),
  getOne: async (sql, args = []) => sqlite.prepare(sql).get(...args) ?? null,
  execute: async (sql, args = []) => {
    attempted.push(sql.trim().startsWith('INSERT INTO ingredient') ? args[0] : null);
    return sqlite.prepare(sql).run(...args.map((v) => (v === undefined ? null : v)));
  },
  executeAtomically: async (statements) => {
    sqlite.exec('BEGIN');
    try {
      for (const stmt of statements) sqlite.prepare(stmt.statement).run(...(stmt.values ?? []));
      sqlite.exec('COMMIT');
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  },
};
const injector = ng.Injector.create({ providers: [{ provide: Database, useValue: db }] });
const repo = ng.runInInjectionContext(injector, () => new Legacy());
const input = {
  name: 'Đậu đỏ QA',
  category: 'Đậu & Hạt',
  calories: 112.75,
  protein: 7.5,
  carbs: 18,
  fat: 2,
  fiber: 3.25,
  source: 'ai',
};
const cases = [];
const id = 'seed-original',
  ref = 'linked-original',
  old = '2001-02-03 04:05:06';
const clock = () => sqlite.prepare("SELECT datetime('now') AS now").get().now;
const dirt = () =>
  sqlite.prepare('SELECT change_version FROM sync_workspace WHERE id=1').get().change_version;
async function record(op, id, data, label) {
  const low = clock(),
    before = dirt();
  attempted = [];
  let result;
  try {
    const v =
      op === 'insertIngredient'
        ? await repo.insert(data)
        : op === 'updateIngredient'
          ? await repo.update(id, data)
          : await repo.delete(id);
    result = { value: v ?? null };
  } catch (e) {
    result = { error: e.message };
  }
  if (op === 'insertIngredient') {
    id = attempted[0];
    assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  }
  const row = sqlite.prepare('SELECT * FROM ingredient WHERE id=?').get(id) ?? null,
    high = clock();
  if (!result.error && op === 'insertIngredient') {
    assert.ok(row.created_at >= low && row.created_at <= high);
    assert.equal(row.updated_at, null);
  }
  if (!result.error && op === 'updateIngredient') {
    assert.ok(row.updated_at >= low && row.updated_at <= high);
    assert.equal(row.source, 'manual');
  }
  const canonical = (v) =>
    JSON.parse(
      JSON.stringify(v, (k, x) =>
        ['created_at', 'updated_at'].includes(k) && typeof x === 'string' && x !== old
          ? 'sqlite-utc'
          : x,
      ),
    );
  const command = { op, id, ...(op === 'deleteIngredient' ? {} : { data }) };
  cases.push({
    label,
    command: JSON.parse(JSON.stringify(command)),
    result: canonical(result),
    row: canonical(row),
    attempted: attempted.length,
    delta: dirt() - before,
  });
  return id;
}
void (async () => {
  for (const migration of MIGRATION_REGISTRY) {
    for (const sql of migration.statements) sqlite.exec(sql);
    sqlite.exec('PRAGMA user_version=' + migration.version);
  }
  await prepareWorkspace(db);
  for (const [key, name] of [
    [id, 'Đậu seed'],
    [ref, 'Đậu tham chiếu'],
  ])
    sqlite
      .prepare(
        'INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber,source,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      )
      .run(key, name, 'Khác', 88, 9, 10, 1, 0, 'db', old);
  sqlite.exec(
    "INSERT INTO dish(id,name,type,source,servings) VALUES('recipe','Món thử','ingredient_based','custom',1);INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight,sort_order) VALUES('link','recipe','linked-original',20,0)",
  );
  sqlite.prepare('VACUUM INTO ?').run(process.argv[3]);
  const created = await record(
    'insertIngredient',
    null,
    { ...input, id: 'ignored', unrecognized: 'ignored', created_at: old },
    'AI insert excludes extra fields',
  );
  await record(
    'insertIngredient',
    null,
    { ...input, name: '', source: 'manual' },
    'repository accepts an empty name',
  );
  await record(
    'insertIngredient',
    null,
    { ...input, name: ' số ', source: 'db', calories: '12.5' },
    'SQLite numeric affinity',
  );
  await record(
    'insertIngredient',
    null,
    { ...input, category: 'not a category' },
    'invalid category',
  );
  await record('insertIngredient', null, { ...input, fat: -1 }, 'negative nutrition');
  await record(
    'insertIngredient',
    null,
    { ...input, fiber: undefined },
    'missing required value is bound as null',
  );
  await record('insertIngredient', null, { ...input, source: null }, 'explicit null source');
  await record('updateIngredient', id, {}, 'empty seeded patch becomes manual');
  await record('updateIngredient', id, { source: 'ai' }, 'ignored source still writes');
  await record(
    'updateIngredient',
    created,
    { calories: 0, fiber: 0, unrecognized: undefined },
    'zero persisted, undefined key ignored',
  );
  await record('updateIngredient', created, { updated_at: old }, 'protected timestamp');
  await record('updateIngredient', created, { id: 'other' }, 'protected id');
  await record('updateIngredient', 'absent', { id: 'invalid' }, 'missing row before invalid key');
  await record('updateIngredient', created, { name: null }, 'null checked by SQLite');
  await record('updateIngredient', created, { carbs: -3 }, 'invalid update leaves original row');
  await record('deleteIngredient', ref, null, 'referenced ingredient stays present');
  await record('deleteIngredient', 'absent', null, 'delete missing still schedules');
  await record('deleteIngredient', created, null, 'delete existing');
  await record('deleteIngredient', created, null, 'repeat delete');
  process.stdout.write(JSON.stringify(cases));
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    sqlite.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });
