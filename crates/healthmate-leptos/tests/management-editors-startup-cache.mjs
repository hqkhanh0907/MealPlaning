import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/app/features/management/leptos/editors/retained-changes.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  plugins: [
    {
      name: 'test-angular-inject',
      setup(b) {
        b.onResolve(
          {
            filter:
              /^@angular\/core$|\/(account-session|ingredient\.repository|dish\.store|ingredient\.store)$/,
          },
          (a) => ({ path: a.path, namespace: 'ports' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'ports' }, (a) => ({
          contents:
            a.path === '@angular/core'
              ? 'export const Injectable=()=>c=>c; export const inject=key=>globalThis.testEditorPorts[key];'
              : 'export const AccountSession="account",IngredientRepository="repo",DishStore="dishes",IngredientStore="ingredients";',
        }));
      },
    },
  ],
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
function signal(value) {
  const read = () => value;
  read.update = (f) => {
    value = f(value);
  };
  read.set = (next) => {
    value = next;
  };
  return read;
}
test('multiple ingredients from one recipe apply retain their commit order without a nutrition revision', async () => {
  const rows = [{ id: 'first' }, { id: 'second' }],
    reads = [];
  const cache = signal([{ id: 'older' }]),
    revision = signal(0);
  globalThis.testEditorPorts = {
    account: { dataBinding: () => 'A' },
    dishes: { dishChanged: signal(0) },
    ingredients: {
      ingredients: cache,
      nutritionRevision: revision,
      addManyToCache(items) {
        cache.update((current) => [...items, ...current]);
      },
    },
    repo: {
      getById: async (id) => {
        reads.push(id);
        return rows.find((r) => r.id === id);
      },
      findByIds: async (ids) => {
        reads.push(ids);
        return ids.map((id) => rows.find((r) => r.id === id));
      },
    },
  };
  const changes = new mod.exports.RetainedEditorChanges();
  changes.apply('A', 'ingredients', 'first', 'save');
  changes.apply('A', 'ingredients', 'second', 'save');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    cache().map((x) => x.id),
    ['first', 'second', 'older'],
  );
  assert.equal(revision(), 0);
  assert.deepEqual(reads, [['first', 'second']]);
  delete globalThis.testEditorPorts;
});

test('the cache distinguishes a manual insert from an AI update selected in a new form', async () => {
  let current = 'one';
  const cache = signal([]),
    revision = signal(0),
    byId = (id) => ({ id, name: id });
  let finish;
  const block = new Promise((resolve) => {
    finish = resolve;
  });
  globalThis.testEditorPorts = {
    account: { dataBinding: () => current },
    dishes: { dishChanged: signal(0) },
    ingredients: {
      ingredients: cache,
      nutritionRevision: revision,
      searchQuery: signal('đậu'),
      addManyToCache: (items) => cache.update((r) => [...items, ...r]),
    },
    repo: {
      getById: async (id) => byId(id),
      searchByName: async (q) => {
        assert.equal(q, 'đậu');
        await block;
        return [byId('A-only')];
      },
    },
  };
  const changes = new mod.exports.RetainedEditorChanges();
  changes.apply('one', 'ingredients', 'new', 'save', false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(revision(), 0);
  assert.deepEqual(cache(), [byId('new')]);
  changes.apply('one', 'ingredients', 'existing', 'save', true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(revision(), 1);
  current = 'two';
  cache.set([byId('B-only')]);
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(cache(), [byId('B-only')]);
  changes.apply('one', 'ingredients', 'existing', 'save', true);
  assert.equal(revision(), 1);
  delete globalThis.testEditorPorts;
});
