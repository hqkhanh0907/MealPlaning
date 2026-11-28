const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Module, createRequire } = require('node:module');
const { dirname, resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const root = resolve(__dirname, '../../..');
const app = createRequire(resolve(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const { Injector, runInInjectionContext } = app('@angular/core');
const { Database } = app('./src/app/core/services/database/database.ts');
const { NativeDatabase } = app('./src/app/core/services/database/native-database.ts');
const { DishIngredientRepository } = app(
  './src/app/core/repositories/dish-ingredient.repository.ts',
);
const { AccountSession } = app('./src/app/core/account/account-session.ts');
const { CATALOG_WRITE_PORT } = app('./src/app/core/account/catalog-write.ts');

function repository(android) {
  const file = 'src/app/core/repositories/dish.repository.ts';
  const revision = process.env.RECIPE_ORACLE_REVISION;
  if (android || !revision) return app('./' + file).DishRepository;
  const ts = app('typescript');
  const raw = execFileSync(
    'git',
    ['-C', process.env.RECIPE_ORACLE_REPO || root, 'show', revision + ':' + file],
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
  return m.exports.DishRepository;
}

async function main(file, android) {
  const sql = new DatabaseSync(file);
  sql.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber,source) VALUES
    ('bean','Đậu','Khác',102.25,9.5,13.75,1.125,5.75,'ai'),('rice','Gạo','Khác',304,8,28,3.5,4,'manual');
    INSERT INTO day_plan(id,date,target_calories,target_protein) VALUES('day','2026-11-29',0,0);
    INSERT INTO meal_slot(id,day_plan_id,meal_type,position) VALUES('slot','day','lunch',1)`);
  const owner = { id: 'aaaaaaaaaaaaaaa' };
  const binding = { ownerId: owner.id, generation: 'one', reason: '' };
  const db = new NativeDatabase('healthmate_aaaaaaaaaaaaaaa', owner.id);
  db.db = {
    execute: async (s) => sql.exec(s),
    query: async (s, args) => ({ values: sql.prepare(s).all(...args) }),
    run: async (s, args) => sql.prepare(s).run(...JSON.parse(JSON.stringify(args))),
  };
  let guards = 0,
    pending = 0;
  db.scheduleWorkspace = async (guard) => {
    if (guard) guards++;
    else pending++;
  };
  const used = new Set();
  const port = {
    binding: async () => binding,
    apply: async ({ command }) => {
      used.add(command.op);
      const out = execFileSync(
        process.env.RECIPE_RUNNER,
        ['--exact', 'dispatch_recipe_command', '--ignored', '--nocapture'],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            RECIPE_DIR: dirname(file),
            RECIPE_COMMAND: JSON.stringify(command),
          },
        },
      );
      const result = JSON.parse(
        out
          .split('\n')
          .find((line) => line.startsWith('REPLY '))
          .slice(6),
      );
      guards += result.guards;
      if (result.error) throw Error(result.error);
      if (result.reply.changed) pending++;
      return { ...binding, value: result.reply.value };
    },
  };
  if (android) app('@capacitor/core').Capacitor.getPlatform = () => 'android';
  const providers = [
    { provide: Database, useValue: db },
    DishIngredientRepository,
    {
      provide: AccountSession,
      useValue: {
        current: () => owner,
        dataBinding: () => owner.id + '#one',
        nativeGeneration: () => binding.generation,
      },
    },
    { provide: CATALOG_WRITE_PORT, useValue: port },
  ];
  if (android) providers.push(app('./src/app/core/account/recipe-data.ts').RecipeData);
  const repo = runInInjectionContext(
    Injector.create({ providers }),
    () => new (repository(android))(),
  );
  const input = {
    name: 'Phở bò',
    description: null,
    type: 'ingredient_based',
    source: 'db',
    servings: 2,
    image_url: null,
    meal_tag: 'lunch',
  };
  const links = [
    { ingredient_id: 'rice', gram_weight: 40.125, sort_order: 2.5 },
    { ingredient_id: 'bean', gram_weight: 82.25, sort_order: 2.5 },
  ];
  const version = () => sql.prepare('SELECT change_version AS v FROM sync_workspace').get().v;
  const ids = new Map();
  const stable = (key, v) => {
    if (typeof v !== 'string') return v;
    if (/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(v)) {
      if (!ids.has(v)) ids.set(v, 'uuid-' + ids.size);
      return ids.get(v);
    }
    if (['created_at', 'updated_at'].includes(key) && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v))
      return 'sqlite-now';
    return v;
  };
  const samples = [];
  async function sample(label, fn) {
    const before = version();
    guards = 0;
    pending = 0;
    let value, error;
    try {
      value = await fn();
    } catch (e) {
      error = e.message;
    }
    samples.push(
      JSON.parse(
        JSON.stringify(
          {
            label,
            dishes: sql.prepare('SELECT * FROM dish ORDER BY rowid').all(),
            links: sql.prepare('SELECT * FROM dish_ingredient ORDER BY rowid').all(),
            value,
            error,
            guards,
            pending,
            delta: version() - before,
          },
          stable,
        ),
      ),
    );
  }
  await sample('empty links', () => repo.insert(input, [], 'void'));
  await sample('insert supplied id and tied fractional order', () =>
    repo.insert(input, links, 'first'),
  );
  await sample('insert with optional fields and zero yield', () =>
    repo.insert(
      { ...input, name: ' Pho ', source: 'ai', servings: 0, meal_tag: undefined },
      [links[1]],
      'second',
    ),
  );
  await sample('insert duplicate id', () => repo.insert(input, links, 'first'));
  await sample('duplicate link rolls back', () => repo.insert(input, [links[0], links[0]], 'bad'));
  await sample('invalid final grams', () =>
    repo.insert(input, [links[0], { ingredient_id: 'bean', gram_weight: -0.5 }], 'bad'),
  );
  await sample('non finite grams', () =>
    repo.insert(input, [{ ingredient_id: 'bean', gram_weight: Infinity }], 'bad'),
  );
  await sample('nonfinite explicit order rolls back', () =>
    repo.insert(
      input,
      [links[0], { ingredient_id: 'bean', gram_weight: 84, sort_order: NaN }],
      'bad',
    ),
  );
  await sample('null order uses input position', () =>
    repo.insert(
      input,
      [{ ingredient_id: 'bean', gram_weight: 84, sort_order: null }],
      'null-order',
    ),
  );
  await sample('foreign key rollback', () =>
    repo.insert(input, [{ ingredient_id: 'absent', gram_weight: 1 }], 'bad'),
  );
  await sample('search wildcard', () => repo.searchByName('%'));
  await sample('search ascii only', () => repo.searchByName('pho'));
  await sample('search underscore', () => repo.searchByName('Ph_'));
  await sample('list before update', () => repo.list());
  await sample('empty name', () => repo.findByNormalizedName(' \t'));
  await sample('ascii case trim', () => repo.findByNormalizedName('\uFEFFpHo\u00A0'));
  await sample('accented match', () => repo.findByNormalizedName(' Phở bò '));
  await sample('get recipe', () => repo.getById('first'));
  await sample('get missing', () => repo.getById('absent'));
  await sample('dishes using ingredient', () => repo.findDishesUsingIngredient('bean'));
  await sample('missing update', () => repo.update('missing', input, links));
  await sample('replace existing links and convert db source', () =>
    repo.update('first', { ...input, name: 'Canh mới', source: 'ai' }, links.slice().reverse()),
  );
  await sample('AI source survives edit', () =>
    repo.update('second', { ...input, name: ' ', source: 'custom', servings: -1 }, [links[0]]),
  );
  await sample('invalid update rolls back links and name', () =>
    repo.update('first', { ...input, name: 'lỗi' }, [
      links[0],
      { ingredient_id: 'bean', gram_weight: 0 },
    ]),
  );
  await sample('photo enclosing transaction rolls back all rows', () =>
    db.withTransaction(async () => {
      await repo.insert({ ...input, source: 'ai' }, links, 'photo-id');
      throw Error('cancel photo');
    }),
  );
  sql.exec(
    "INSERT INTO planned_dish(id,meal_slot_id,dish_id,servings) VALUES('planned','slot','first',1)",
  );
  await sample('reference count', () => repo.countReferences('first'));
  await sample('count missing', () => repo.countReferences('missing'));
  await sample('delete referenced', () => repo.delete('first'));
  await sample('delete missing', () => repo.delete('missing'));
  await sample('delete cascades links', () => repo.delete('second'));
  sql.exec('DROP VIEW dish_with_totals');
  await sample('postcommit read failure keeps new dish and links', () =>
    repo.insert(input, links, 'committed'),
  );
  assert.equal(
    sql.prepare("SELECT COUNT(*) AS n FROM dish_ingredient WHERE dish_id='committed'").get().n,
    2,
  );
  if (android)
    for (const op of [
      'listDishes',
      'searchDishes',
      'findDishByName',
      'getRecipe',
      'dishesUsingIngredient',
      'countPlannedDishReferences',
      'insertRecipe',
      'updateRecipe',
      'deleteRecipe',
    ]) {
      assert.ok(used.has(op), 'Android repository never dispatched ' + op);
    }
  sql.close();
  process.stdout.write(JSON.stringify(samples));
}
main(process.argv[2], process.argv[3] === 'android').catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
