import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { build } from 'esbuild';
import initSqlJs from 'sql.js';

const require = createRequire(import.meta.url);
const { outputFiles } = await build({
  stdin: {
    contents:
      "export {ingredientEditorData} from './ingredient-data'; export {recipeEditorData} from './recipe-data';",
    resolveDir: 'src/app/features/management/leptos/editors',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  plugins: [
    {
      name: 'injected-editor-platform',
      setup(builder) {
        builder.onResolve({ filter: /\.\.\/standalone\/data$/ }, () => ({
          path: 'platform',
          namespace: 'test',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents:
            'export const androidManagementPlatform = {}; export const managementData = () => ({});',
        }));
      },
    },
  ],
});
const exported = {};
new Function('module', 'exports', 'require', outputFiles[0].text)(exported, exported, require);
const { ingredientEditorData, recipeEditorData } = exported.exports;
const SQL = await initSqlJs();
const input = {
  name: 'Đậu thử',
  category: 'Đậu & Hạt',
  calories: 72,
  protein: 4,
  carbs: 15,
  fat: 0,
  fiber: null,
  source: 'ai',
};
const columns = Object.keys(input);
const id = '464721dd-dc0f-481a-a040-0c8243ba083d';

function fixture() {
  const db = new SQL.Database();
  db.run(
    'CREATE TABLE ingredient(id TEXT PRIMARY KEY, name TEXT, category TEXT, calories REAL, protein REAL, carbs REAL, fat REAL, fiber REAL, source TEXT, created_at TEXT, updated_at TEXT)',
  );
  const get = () => {
    const stmt = db.prepare('SELECT * FROM ingredient WHERE id=?', [id]);
    try {
      return stmt.step() ? stmt.getAsObject() : null;
    } finally {
      stmt.free();
    }
  };
  const state = { generation: 'one', failure: '', loseRead: false };
  const bind = () => ({ ownerId: 'aaaaaaaaaaaaaaa', generation: state.generation, reason: '' });
  const writer = { hasActiveTransaction: false, accountWriter: async () => writer };
  const writes = [];
  const data = ingredientEditorData(
    { ...bind(), isCurrent: () => true },
    {
      authority: async () => bind(),
      writer: async () => writer,
      catalogRead: async ({ command }) => {
        if (state.loseRead) {
          state.loseRead = false;
          throw Error('read interrupted');
        }
        return { ownerId: bind().ownerId, op: command.op, value: get() };
      },
      catalog: {
        binding: async () => bind(),
        apply: async ({ command }) => {
          const mode = state.failure;
          state.failure = '';
          if (mode === 'before') throw Error('write interrupted');
          if (command.op === 'insertIngredient') {
            db.run(
              'INSERT INTO ingredient(id,' +
                columns.join(',') +
                ') VALUES(' +
                Array(columns.length + 1)
                  .fill('?')
                  .join(',') +
                ')',
              [command.id, ...columns.map((k) => command.data[k])],
            );
          } else {
            assert.equal(command.op, 'updateIngredient');
            db.run(
              'UPDATE ingredient SET ' + columns.map((k) => k + '=?').join(',') + ' WHERE id=?',
              [...columns.map((k) => (k === 'source' ? 'manual' : command.data[k])), command.id],
            );
          }
          writes.push(command.op);
          if (mode === 'after') throw Error('acknowledgement lost');
          return { ...bind(), value: command.op === 'insertIngredient' ? get() : null };
        },
      },
    },
  );
  return { db, data, get, state, writes };
}

test('a committed new AI ingredient is acknowledged on retry without a second INSERT', async () => {
  const f = fixture();
  try {
    f.state.failure = 'after';
    await assert.rejects(f.data.save(null, id, input), /acknowledgement lost/);
    f.state.loseRead = true;
    await assert.rejects(f.data.save(null, id, input), /read interrupted/);
    assert.deepEqual(await f.data.save(null, id, input), { id });
    assert.deepEqual(f.writes, ['insertIngredient']);
    assert.equal(f.get().source, 'ai');
    assert.equal(f.get().fiber, null);
  } finally {
    f.db.close();
  }
});

test('an unsuccessful write retries, and an acknowledged update uses manual source even for an AI proposal', async () => {
  const f = fixture();
  try {
    f.state.failure = 'before';
    await assert.rejects(f.data.save(null, id, input), /write interrupted/);
    assert.equal(f.get(), null);
    await f.data.save(null, id, input);
    f.state.failure = 'after';
    const update = { ...input, name: 'Đậu đã sửa' };
    await assert.rejects(f.data.save(id, 'unused', update), /acknowledgement lost/);
    await f.data.save(id, 'unused', update);
    assert.deepEqual(f.writes, ['insertIngredient', 'updateIngredient']);
    assert.equal(f.get().source, 'manual');
  } finally {
    f.db.close();
  }
});

test('a changed draft can update its own committed insert and rejects a foreign row or rotated generation', async () => {
  for (const scenario of ['own', 'collision', 'generation']) {
    const f = fixture();
    try {
      f.state.failure = 'after';
      await assert.rejects(f.data.save(null, id, input));
      const update = { ...input, name: 'Thay đổi sau lưu' };
      if (scenario === 'own') {
        await f.data.save(null, id, update);
        assert.deepEqual(f.writes, ['insertIngredient', 'updateIngredient']);
        assert.equal(f.get().name, update.name);
      } else {
        if (scenario === 'collision')
          f.db.run("UPDATE ingredient SET name='Thay từ màn khác' WHERE id=?", [id]);
        else f.state.generation = 'two';
        await assert.rejects(f.data.save(null, id, update));
        assert.deepEqual(f.writes, ['insertIngredient']);
      }
    } finally {
      f.db.close();
    }
  }
});

function recipeFixture() {
  const db = new SQL.Database();
  db.run(
    'CREATE TABLE ingredient(id TEXT PRIMARY KEY,name TEXT,category TEXT,calories REAL,protein REAL,carbs REAL,fat REAL,fiber REAL,source TEXT)',
  );
  db.run("INSERT INTO ingredient VALUES('elsewhere','Đậu có sẵn','Khác',42,2,6,1,1,'manual')");
  const state = { generation: 'one', loseAfter: false },
    attempts = [];
  function query(statement, values) {
    const cursor = db.prepare(statement, values),
      result = [];
    try {
      while (cursor.step()) result.push(cursor.getAsObject());
      return result;
    } finally {
      cursor.free();
    }
  }
  const bind = () => ({ ownerId: 'aaaaaaaaaaaaaaa', generation: state.generation, reason: '' });
  const writer = { hasActiveTransaction: false, accountWriter: async () => writer };
  const data = recipeEditorData(
    { ...bind(), isCurrent: () => true },
    {
      authority: async () => bind(),
      writer: async () => writer,
      catalogRead: async ({ command }) => {
        assert.equal(command.op, 'findByIds');
        return {
          ownerId: bind().ownerId,
          op: command.op,
          value: command.ids.flatMap((key) => query('SELECT * FROM ingredient WHERE id=?', [key])),
        };
      },
      catalog: {
        binding: async () => bind(),
        apply: async ({ command }) => {
          assert.equal(command.op, 'applyRecipeIngredients');
          const createdIngredientIds = [],
            dishIngredients = [];
          db.run('BEGIN');
          for (const item of command.items) {
            let key = item.id;
            if (item.new) {
              const row = item.new,
                found = query('SELECT id FROM ingredient WHERE name=?', [row.name])[0];
              key = found?.id ?? item.newId;
              if (!found) {
                db.run("INSERT INTO ingredient VALUES(?,?,?,?,?,?,?,?,'ai')", [
                  key,
                  row.name,
                  row.category,
                  row.caloriesPer100g,
                  row.proteinPer100g,
                  row.carbsPer100g,
                  row.fatPer100g,
                  row.fiberPer100g,
                ]);
                createdIngredientIds.push(key);
              }
            }
            dishIngredients.push({
              ingredient_id: key,
              gram_weight: item.grams,
              sort_order: dishIngredients.length,
            });
          }
          db.run('COMMIT');
          attempts.push({
            proposed: command.items.map((x) => x.newId ?? x.id),
            createdIngredientIds,
          });
          if (state.loseAfter) {
            state.loseAfter = false;
            throw Error('apply acknowledgement lost');
          }
          return { ...bind(), value: { createdIngredientIds, dishIngredients } };
        },
      },
    },
  );
  const proposal = (name, grams) => ({
    new: {
      name,
      category: 'Rau củ',
      caloriesPer100g: 40,
      proteinPer100g: 1,
      carbsPer100g: 5,
      fatPer100g: 0,
      fiberPer100g: 2,
    },
    grams,
  });
  return { data, db, state, attempts, query, proposal };
}
test('retrying an AI apply publishes only its real committed creations in order, once', async () => {
  const f = recipeFixture();
  try {
    const choices = [
      f.proposal('Cà chua', 80),
      f.proposal('Đậu có sẵn', 70),
      f.proposal('Cà chua', 10),
      f.proposal('Hành', 5),
    ];
    f.state.loseAfter = true;
    await assert.rejects(f.data.apply(choices), /acknowledgement lost/);
    const newlyCreated = f.attempts[0].createdIngredientIds;
    assert.equal(newlyCreated.length, 2);
    const recovered = await f.data.apply(
      choices.map((c, n) => (n === 0 ? { ...c, grams: 100 } : c)),
    );
    assert.deepEqual(recovered.createdIngredientIds, newlyCreated);
    assert.deepEqual(f.attempts[1].proposed, f.attempts[0].proposed);
    assert.deepEqual(f.attempts[1].createdIngredientIds, []);
    assert.deepEqual(
      recovered.dishIngredients.map((x) => x.ingredient_id),
      [newlyCreated[0], 'elsewhere', newlyCreated[0], newlyCreated[1]],
    );
    assert.equal(recovered.dishIngredients[0].gram_weight, 100);
    assert.deepEqual((await f.data.apply(choices)).createdIngredientIds, []);
    assert.equal(f.query('SELECT COUNT(*) AS n FROM ingredient', [])[0].n, 3);
  } finally {
    f.db.close();
  }
});
test('an uncertain AI apply rejects a new generation or a conflicting row without publishing it', async () => {
  for (const scenario of ['generation', 'collision']) {
    const f = recipeFixture();
    try {
      const choices = [f.proposal('Hành', 12)];
      f.state.loseAfter = true;
      await assert.rejects(f.data.apply(choices));
      if (scenario === 'generation') f.state.generation = 'two';
      else f.db.run("UPDATE ingredient SET calories=99 WHERE name='Hành'");
      await assert.rejects(f.data.apply(choices));
      assert.equal(f.attempts.length, 1);
    } finally {
      f.db.close();
    }
  }
});
