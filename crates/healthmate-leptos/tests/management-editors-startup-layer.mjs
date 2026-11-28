import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { MockWindow } from '@stencil/core/mock-doc';

const source = await build({
  entryPoints: ['src/app/features/management/leptos/editors/document-route-layer.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  plugins: [
    {
      name: 'injected-factory',
      setup(b) {
        b.onResolve({ filter: /^\.\/entry$/ }, () => ({
          path: 'dynamic-editor',
          namespace: 'fixture',
        }));
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents:
            'export function openManagementEditor() { throw Error("Unexpected default factory") }',
        }));
      },
    },
  ],
});
const module = { exports: {} };
new Function('module', 'exports', source.outputFiles[0].text)(module, module.exports);
const { ManagementEditorLayer } = module.exports;
const create = '/tabs/management/dish/new?mode=ai',
  view = '/tabs/management/ingredient/edit/123';
const ctx = { target: 2100, online: true, configured: true };
function fixture() {
  const w = new MockWindow();
  Object.assign(globalThis, {
    document: w.document,
    HTMLElement: w.HTMLElement,
    location: new URL('https://localhost/tabs/management'),
    requestAnimationFrame: () => 0,
  });
  const app = document.createElement('ion-app'),
    catalog = document.createElement('main');
  document.body.appendChild(app);
  app.appendChild(catalog);
  catalog.inert = false;
  const calls = [],
    visits = [];
  let allowed = true;
  const layer = new ManagementEditorLayer(
    { ownerId: 'a', generation: 'epoch', isCurrent: () => allowed },
    {
      navigateApproved: async (url) => {
        calls.push(['navigate', url]);
        return true;
      },
      backApproved: async () => {
        calls.push(['back']);
        return true;
      },
      changed: (...args) => calls.push(['changed', ...args]),
    },
    (root, route, lease, host) =>
      new Promise((resolve) => {
        const panel = {
          guard: async () => true,
          back: async () => host.back(),
          dispose: async () => calls.push(['dispose', route.kind]),
          target: (k) => calls.push(['target', k]),
          availability: (...a) => calls.push(['available', ...a]),
          refresh: async () => calls.push(['refresh']),
        };
        visits.push({ root, route, host, lease, panel, finish: () => resolve(panel) });
      }),
  );
  return {
    app,
    catalog,
    layer,
    visits,
    calls,
    expire: () => {
      allowed = false;
    },
  };
}
test('only a committed editor can navigate and a hidden catalogue returns after close', async () => {
  const f = fixture();
  const opened = f.layer.show(
    f.app,
    create,
    ctx,
    () => true,
    () => f.calls.push(['commit', create]),
  );
  const [v] = f.visits;
  assert.equal(v.root.inert, true);
  assert.equal(f.catalog.inert, true);
  assert.equal(await v.host.navigate('/settings'), false);
  assert.equal(await v.host.back(), false);
  f.layer.target(2300);
  f.layer.availability(false, false);
  v.finish();
  assert.equal(await opened, true);
  assert.equal(v.root.inert, false);
  assert.ok(f.calls.some(([op, n]) => op === 'target' && n === 2300));
  assert.ok(f.calls.some(([op, a, b]) => op === 'available' && a === false && b === false));
  assert.equal(await v.host.navigate('/settings'), true);
  assert.ok(
    f.calls.findIndex(([op]) => op === 'commit') < f.calls.findIndex(([op]) => op === 'navigate'),
  );
  f.layer.close();
  assert.equal(f.catalog.inert, false);
  assert.equal(v.root.isConnected, false);
  assert.equal(await v.host.navigate('/settings'), false);
});

test('a superseded mount disposes only its own panel and cannot commit old history', async () => {
  const f = fixture();
  const commits = [];
  const one = f.layer.show(
    f.app,
    create,
    ctx,
    () => true,
    () => commits.push(create),
  );
  assert.equal(await f.layer.guard(view), true);
  const two = f.layer.show(
    f.app,
    view,
    ctx,
    () => true,
    () => commits.push(view),
  );
  f.visits[1].finish();
  assert.equal(await two, true);
  f.visits[0].finish();
  assert.equal(await one, false);
  assert.deepEqual(commits, [view]);
  assert.deepEqual(
    f.calls.filter(([op]) => op === 'dispose'),
    [['dispose', 'dish']],
  );
  f.expire();
  assert.equal(await f.layer.guard('/settings'), false);
  f.layer.free();
  assert.equal(f.catalog.inert, false);
});

test('changing only a fragment preserves the original editor, and a refused history commit restores its source', async () => {
  const f = fixture();
  const opening = f.layer.show(f.app, view, ctx, () => true);
  f.visits[0].finish();
  await opening;
  assert.equal(await f.layer.guard(view + '#details'), true);
  assert.equal(await f.layer.show(f.app, view + '#details', ctx, () => true), true);
  assert.equal(f.visits.length, 1);
  const failed = f.layer.show(
    f.app,
    create,
    ctx,
    () => true,
    () => {
      throw Error('History refused the entry');
    },
  );
  f.visits[1].finish();
  await assert.rejects(failed, /History refused/);
  assert.equal(f.layer.activeUrl, null);
  assert.equal(f.catalog.inert, false);
});
