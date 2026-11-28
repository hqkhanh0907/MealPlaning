const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { Module, createRequire } = require('node:module');
const { resolve, dirname, join } = require('node:path');
const root = resolve(__dirname, '../../..');
const app = createRequire(join(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const ng = app('@angular/core');
const old = process.env.SYNC_CONTROLLER_ORACLE_REVISION || '367faac2';
function original(native, session, db, prepare, watch) {
  const file = 'src/app/core/account/account-sync.ts';
  const source = execFileSync(
    'git',
    ['-C', process.env.SYNC_CONTROLLER_ORACLE_REPO || root, 'show', old + ':' + file],
    { encoding: 'utf8' },
  );
  const m = new Module(resolve(root, file), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(dirname(m.filename));
  const load = m.require.bind(m);
  m.require = (id) => {
    if (id === './native-account') return { nativeAccount: native };
    if (id === './workspace-snapshot') return { prepareWorkspace: prepare };
    if (id === '@angular/core')
      return {
        ...ng,
        effect: watch,
        inject: (token) => (token.name === 'AccountSession' ? session : db),
      };
    return load(id);
  };
  const ts = app('typescript');
  m._compile(
    ts.transpileModule(source, {
      compilerOptions: {
        experimentalDecorators: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    m.filename,
  );
  return new m.exports.AccountSync();
}
const A = 'aaaaaaaaaaaaaaa',
  B = 'bbbbbbbbbbbbbbb';
const conflict = {
  operationId: 'one',
  revision: 7,
  items: [{ key: 'set-1', field: 'reps', kind: 'workout_set_edit', local: 7, server: 8 }],
};
const choices = { 'set-1': 'local' };
async function trace(wasm) {
  let owner = A,
    gen = 'g1',
    online = true,
    required = true,
    ready = false,
    next = {},
    release = null,
    block = false,
    fail = false,
    gatePrepare = false,
    releasePrepare = null;
  const calls = [],
    snapshots = [];
  let reloads = 0;
  let notify = () => {};
  const session = {
    current: () => (owner ? { id: owner } : null),
    get required() {
      return required;
    },
  };
  const db = {
    get workspaceSchemaReady() {
      return ready;
    },
  };
  async function prepare() {
    calls.push(['prepare']);
    if (gatePrepare) await new Promise((r) => (releasePrepare = r));
    ready = true;
  }
  async function response(op, options) {
    const norm = { ...options };
    if (wasm && op !== 'status') assert.equal(norm.generation, gen);
    delete norm.generation;
    calls.push([op, op === 'status' ? null : norm]);
    const value = next;
    if (block) await new Promise((r) => (release = r));
    if (fail) throw new Error('Local transport failed');
    return value;
  }
  const native = {
    status: () => response('status'),
    syncNow: (q) => response('sync', q),
    resolveConflict: (q) => response('resolve', q),
    resolveWorkoutConflict: (q) => response('workout', q),
  };
  let view = { status: 'idle', reason: '', lastSync: null, workoutConflict: null };
  const nativeHandle = wasm?.openAccountSync((op, q) => {
    switch (op) {
      case 'binding':
        return owner ? { ownerId: owner, key: owner + '/' + gen, generation: gen } : null;
      case 'required':
        return required;
      case 'schemaReady':
        return ready;
      case 'prepare':
        return prepare();
      case 'online':
        return online;
      case 'publish':
        view = q;
        return;
      case 'reload':
        reloads++;
        return;
      case 'status':
      case 'sync':
      case 'resolve':
      case 'workout':
        return response(op, q);
      default:
        throw Error(op);
    }
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      get onLine() {
        return online;
      },
    },
  });
  globalThis.window = {
    location: {
      reload() {
        reloads++;
      },
    },
  };
  let api;
  if (nativeHandle) {
    notify = () => nativeHandle.bind();
    api = {
      initialize: (restore) => nativeHandle.initialize(restore),
      refreshStatus: (reload = true) => nativeHandle.refreshStatus(reload),
      sync: (restore = false) => nativeHandle.transfer('sync', null, !restore),
      resolveConflict: (server) => nativeHandle.transfer('resolve', server, true),
      resolveWorkoutConflict: (choices) => nativeHandle.transfer('workout', choices, true),
    };
  } else {
    api = original(native, session, db, prepare, (fn) => {
      notify = fn;
      fn();
    });
  }
  const mark = (label) => {
    const current = wasm
      ? view
      : {
          status: api.status(),
          reason: api.reason(),
          lastSync: api.lastSync(),
          workoutConflict: api.workoutConflict(),
        };
    snapshots.push(structuredClone({ label, calls: [...calls], view: current, reloads }));
  };
  await api.sync();
  await api.refreshStatus();
  mark('before init');
  required = false;
  await api.initialize(true);
  mark('no required account');
  required = true;
  online = false;
  next = { status: 'saved', lastSync: 't0', remoteRevision: 3 };
  await api.initialize(true);
  mark('fresh offline workspace');
  online = true;
  await api.initialize(true);
  mark('restore does not reload');
  next = { status: 'saved', lastSync: 't1', remoteRevision: 4 };
  await api.refreshStatus();
  mark('advanced revision');
  next = { status: 'conflict', reason: 'overlap', remoteRevision: 3, workoutConflict: conflict };
  await api.refreshStatus();
  mark('lower revision does not reload');
  block = true;
  next = { status: 'saved', lastSync: 't2', remoteRevision: 5 };
  const pending = api.resolveWorkoutConflict(choices),
    duplicate = api.sync();
  assert.strictEqual(pending, duplicate);
  await api.refreshStatus();
  mark('single operation in flight');
  release();
  block = false;
  await pending;
  mark('specific choices sent once');
  await api.resolveWorkoutConflict({});
  mark('no active conflict');
  next = { status: 'saved', remoteRevision: 6 };
  await api.resolveConflict(false);
  mark('choose local workspace');
  next = { status: 'saved', remoteRevision: 7 };
  await api.resolveConflict(true);
  mark('choose remote workspace');
  fail = true;
  await api.sync();
  mark('failed command');
  await api.refreshStatus();
  mark('failed poll');
  fail = false;
  block = true;
  next = { status: 'saved', remoteRevision: 12 };
  const stale = api.sync();
  owner = B;
  gen = 'g2';
  notify();
  mark('owner switched');
  release();
  block = false;
  await stale;
  mark('late result ignored');
  ready = true;
  next = { status: 'expired', reason: 'session_revoked' };
  await api.initialize(false);
  mark('revoked');
  owner = null;
  notify();
  await api.initialize(true);
  mark('signed out');
  owner = A;
  gen = 'g3';
  notify();
  ready = false;
  gatePrepare = true;
  const init = api.initialize(false);
  await Promise.resolve();
  owner = B;
  gen = 'g4';
  notify();
  releasePrepare();
  await init;
  mark('account changed during prepare');
  nativeHandle?.free();
  return snapshots;
}
async function main() {
  const expected = await trace(null);
  assert.equal(expected.find((x) => x.label === 'advanced revision').reloads, 1);
  assert.equal(expected.find((x) => x.label === 'owner switched').view.status, 'idle');
  if (process.argv[2] === '--capture') {
    console.log(JSON.stringify(expected));
    return;
  }
  const dir = process.argv[2] || join(root, 'target/leptos-web');
  const wasm = await import(
    'data:text/javascript;base64,' +
      readFileSync(join(dir, 'healthmate_dashboard.js')).toString('base64')
  );
  await wasm.default({ module_or_path: readFileSync(join(dir, 'healthmate_dashboard_bg.wasm')) });
  assert.equal(typeof wasm.openAccountSync, 'function', 'Missing Rust account sync controller');
  const actual = await trace(wasm);
  expected.forEach((entry, i) => assert.deepEqual(actual[i], entry, entry.label));
  console.log(expected.length + ' account sync transitions match the original Angular service.');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
