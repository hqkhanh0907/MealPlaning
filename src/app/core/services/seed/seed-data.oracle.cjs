const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '../../../../..');
const app = createRequire(path.join(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const ng = app('@angular/core');
const { of } = app('rxjs');
const { HttpClient } = app('@angular/common/http');
const { Database } = app(path.join(root, 'src/app/core/services/database/database.ts'));
const { NativeDatabase } = app(
  path.join(root, 'src/app/core/services/database/native-database.ts'),
);
const { SeedLoader } = app(path.join(root, 'src/app/core/services/seed/seed-loader.ts'));
const steps = JSON.parse(fs.readFileSync(0, 'utf8'));
const sql = new DatabaseSync(process.argv[2]);
const db = new NativeDatabase('healthmate_aaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaa');
const scheduled = [];
db.db = {
  run: async (statement, args = []) => sql.prepare(statement).run(...args),
  query: async (statement, args = []) => ({ values: sql.prepare(statement).all(...args) }),
  execute: async (statement) => sql.exec(statement),
};
db.scheduleWorkspace = async (guard) => {
  scheduled.push(guard ? 'guard' : 'pending');
};
const http = { get: (url) => of(JSON.parse(fs.readFileSync(path.join(root, 'src', url), 'utf8'))) };
const injector = ng.Injector.create({
  providers: [
    { provide: Database, useValue: db },
    { provide: HttpClient, useValue: http },
  ],
});
const loader = ng.runInInjectionContext(injector, () => new SeedLoader());
function canonical(conn, idMap) {
  const result = {};
  for (const [tbl, order] of [
    ['ingredient', 'id'],
    ['dish', 'id'],
    ['dish_ingredient', 'dish_id, sort_order'],
    ['seed_artifact', 'artifact_id'],
  ]) {
    result[tbl] = conn
      .prepare('SELECT * FROM ' + tbl + ' ORDER BY ' + order)
      .all()
      .map((raw) => {
        const row = { ...raw };
        if (tbl === 'dish_ingredient') {
          assert.match(
            row.id,
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
          );
          if (!idMap.has(row.id)) idMap.set(row.id, 'link-' + idMap.size);
          row.id = idMap.get(row.id);
        }
        for (const key of ['inserted_at', 'created_at'])
          if (row[key] != null) {
            assert.match(row[key], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
            row[key] = 'SQLite default';
          }
        return row;
      });
  }
  result.changeVersion = conn
    .prepare('SELECT change_version FROM sync_workspace WHERE id=1')
    .get().change_version;
  return result;
}
(async () => {
  const rustIds = new Map(),
    tsIds = new Map();
  for (const step of steps) {
    if (step.setup) sql.exec(step.setup);
    scheduled.length = 0;
    const counts = await loader.run();
    assert.deepEqual(counts, step.counts, step.label);
    assert.deepEqual(scheduled, step.guard ? ['guard', 'pending'] : [], step.label);
    assert.equal(loader.dataRevision(), step.revision, step.label);
    const native = new DatabaseSync(step.snapshot, { readOnly: true });
    try {
      assert.deepEqual(canonical(native, rustIds), canonical(sql, tsIds), step.label);
    } finally {
      native.close();
    }
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.close());
