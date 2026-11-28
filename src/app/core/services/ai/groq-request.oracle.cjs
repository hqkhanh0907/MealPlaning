const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Module } = require('node:module');
require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext } = require('@angular/core');
const { HttpClient } = require('@angular/common/http');
const { z } = require('zod');
const { AccountSession } = require('../../account/account-session.ts');
const currentCredentials = require('./groq-credentials.ts');
const currentClient = require('./groq-client.ts');
const { generateAndroidGroq } = require('./groq-platform.ts');
const root = path.resolve(__dirname, '../../../../..');

function oldSource(file, overrides = {}) {
  const ts = require('typescript');
  const at = process.env.GROQ_REQUEST_ORACLE_REVISION || 'fe699b2b';
  const name = 'src/app/core/services/ai/' + file;
  const source = execFileSync(
    'git',
    ['-C', process.env.GROQ_REQUEST_ORACLE_REPO || root, 'show', at + ':' + name],
    { encoding: 'utf8' },
  );
  const m = new Module(path.join(root, name), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(path.dirname(m.filename));
  const fallback = m.require.bind(m);
  m.require = (id) => overrides[id] ?? fallback(id);
  m._compile(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: true,
      },
    }).outputText,
    m.filename,
  );
  return m.exports;
}
const oldCredentials = oldSource('groq-credentials.ts', {
  '@capacitor/core': { ...require('@capacitor/core'), registerPlugin: () => ({}) },
});
const oldClient = oldSource('groq-client.ts', { './groq-credentials': oldCredentials });
const schema = z.object({ text: z.string().trim() }).strict();
const owner = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
const image = 'data:image/jpeg;base64,' + 'A'.repeat(128 * 1024);
const text = [
  { role: 'system', content: 'Hệ thống' },
  { role: 'user', content: 'Lịch ăn \ud800🍱' },
];
const photo = [
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Bữa trưa' },
      { type: 'image_url', image_url: { url: image } },
    ],
  },
];

function normalizedError(error) {
  if (typeof error.status === 'number') return { http: error.status };
  if (typeof error.code === 'string') return { code: error.code, message: error.message };
  if (error instanceof z.ZodError) return { schema: error.issues };
  return { kind: error.name, message: error.message };
}

async function run(client, credentials, sample, wasm) {
  const { messages = text, name = 'daily_insight', timeoutMs = 30000, tokens } = sample;
  let calls = 0,
    wire,
    refresh = 0;
  const native = {
    generate: async (options) => {
      calls++;
      assert.equal(options.payload.messages, messages);
      assert.equal(options.payload.messages[0].content, messages[0].content);
      wire = JSON.stringify(options);
      if (sample.failure) throw sample.failure;
      return (
        sample.reply ?? { status: 200, content: JSON.stringify({ text: '  \ud800🍱\udc00  ' }) }
      );
    },
  };
  let value, error;
  try {
    if (wasm) {
      value = await generateAndroidGroq(
        { name, schema, messages, timeoutMs, maxOutputTokens: tokens },
        { ownerId: owner.id, isCurrent: () => true },
        native,
        wasm,
      );
    } else {
      const injector = Injector.create({
        providers: [
          { provide: HttpClient, useValue: {} },
          { provide: AccountSession, useValue: { current: () => owner } },
          { provide: credentials.NATIVE_GROQ, useValue: native },
          {
            provide: credentials.GroqCredentials,
            useValue: {
              supported: true,
              refresh: () => {
                refresh++;
              },
            },
          },
        ],
      });
      const actor = runInInjectionContext(injector, () => new client.GroqClient());
      value = await actor.generate(name, schema, messages, timeoutMs, tokens);
    }
  } catch (e) {
    error = normalizedError(e);
  }
  return { value, error, calls, wire, refresh };
}
async function main() {
  const dir = process.argv[2] || path.join(root, 'target/leptos-web');
  const source = fs.readFileSync(path.join(dir, 'healthmate_dashboard.js'), 'utf8');
  const wasm = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  );
  await wasm.default({
    module_or_path: fs.readFileSync(path.join(dir, 'healthmate_dashboard_bg.wasm')),
  });
  assert.equal(typeof wasm.prepareAndroidGroq, 'function');
  const cases = [
    {},
    { tokens: 0 },
    { tokens: NaN },
    { tokens: -2 },
    { tokens: 1024 },
    { name: 'food_photo_analysis', messages: photo, timeoutMs: 60000 },
    ...[0, 199, 200, 204, 299, 300, 401, 402, 403, 429, 500].map((status) => ({
      reply: { status, content: 'this is not JSON' },
    })),
    { reply: { status: 200 } },
    { reply: { status: 200, content: '{"extra":1}' } },
    { reply: { status: 200, content: 'null' } },
    ...[
      'groq_timeout',
      'groq_session_changed',
      'groq_not_configured',
      'unknown_native_failure',
    ].map((code) => ({ failure: { code, message: 'synthetic private details' } })),
  ];
  for (const c of cases) {
    const old = await run(oldClient, oldCredentials, c, null);
    const angular = await run(currentClient, currentCredentials, c, null);
    const actual = await run(null, null, c, wasm);
    assert.equal(old.calls, 1);
    assert.equal(actual.calls, 1);
    assert.deepEqual(old, angular);
    assert.deepEqual(
      { wire: actual.wire, value: actual.value, error: actual.error },
      { wire: old.wire, value: old.value, error: old.error },
    );
  }
  console.log(
    cases.length + ' text and photo fixtures match the pinned client and the WebAssembly contract.',
  );
}
main().catch((e) => {
  console.error(e.name + ': ' + e.message.slice(0, 700));
  process.exitCode = 1;
});
