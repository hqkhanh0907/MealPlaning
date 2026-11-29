const path = require('node:path');
const { createRequire } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '../../../../../..');
const app = createRequire(path.join(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const { Injector, runInInjectionContext } = app('@angular/core');
const { Database } = app('./src/app/core/services/database/database.ts');
const { ExerciseRepository } = app('./src/app/core/repositories/exercise.repository.ts');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const injector = Injector.create({
  providers: [
    {
      provide: Database,
      useValue: { query: async (sql, params) => db.prepare(sql).all(...params) },
    },
  ],
});
runInInjectionContext(injector, () => new ExerciseRepository())
  .list({ limit: 1000 })
  .then((rows) => process.stdout.write(JSON.stringify(rows)))
  .finally(() => db.close());
