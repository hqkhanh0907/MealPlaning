const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { execFileSync } = require('node:child_process');
require('tsx/cjs');
require('@angular/compiler');
const { requestFitnessPlan } = require('./ai.ts');
const root = path.resolve(__dirname, '../../../../../..');
async function run() {
  const dir = process.argv[2] || path.join(root, 'target/leptos-web');
  const js = fs.readFileSync(path.join(dir, 'healthmate_dashboard.js'));
  const wasm = await import('data:text/javascript;base64,' + js.toString('base64'));
  await wasm.default({
    module_or_path: fs.readFileSync(path.join(dir, 'healthmate_dashboard_bg.wasm')),
  });
  assert.equal(typeof wasm.prepareTrainingPlan, 'function');
  assert.equal(typeof wasm.prepareAndroidGroq, 'function');
  const cases = JSON.parse(
    execFileSync('node', [path.join(__dirname, 'plan-ai.oracle.cjs'), '--cases'], {
      encoding: 'utf8',
    }),
  );
  let current = true;
  const lease = { ownerId: 'synthetic-owner', generation: 'g1', isCurrent: () => current };
  for (const fixture of cases) {
    let calls = 0,
      result = null,
      error = null;
    const send = async (options) => {
      calls++;
      assert.equal(options.ownerId, lease.ownerId);
      assert.equal(options.generation, lease.generation);
      assert.equal(options.timeoutMs, 60_000);
      const { messages, max_completion_tokens: tokens } = options.payload;
      assert.equal(tokens, 8192);
      assert.equal(messages[0].content, fixture.expected.request.system);
      assert.equal(messages[1].content, fixture.expected.request.prompt);
      return { status: 200, content: JSON.stringify(fixture.response) };
    };
    try {
      result = await requestFitnessPlan(wasm, lease, fixture.input, { generate: send });
    } catch (e) {
      error = e.message;
    }
    assert.equal(calls, fixture.expected.request ? 1 : 0, fixture.label);
    assert.deepEqual(result, fixture.expected.draft, fixture.label);
    assert.equal(error, fixture.expected.error, fixture.label);
  }
  const basic = cases.find((c) => c.label === 'basic');
  const text = 'Mẫu \ud800 🏋️‍♀️ \ue000 tiếng Việt';
  const input = structuredClone(basic.input);
  input.exercises[0].name_vi = text;
  const raw = { ...basic.response, name: text };
  const projected = await requestFitnessPlan(wasm, lease, input, {
    generate: async ({ payload }) => {
      assert.ok(payload.messages[1].content.includes(text));
      return { status: 200, content: JSON.stringify(raw) };
    },
  });
  assert.equal(projected.name, text);
  await assert.rejects(
    requestFitnessPlan(wasm, lease, basic.input, {
      generate: async () => ({
        status: 200,
        content: JSON.stringify({ ...basic.response, unexpected: 1 }),
      }),
    }),
    /không hợp lệ/,
  );
  let invoked = 0;
  current = false;
  await assert.rejects(
    requestFitnessPlan(wasm, lease, basic.input, {
      generate: async () => {
        invoked++;
      },
    }),
    /thay đổi/,
  );
  assert.equal(invoked, 0);
  current = true;
  let started, finish;
  const pending = new Promise((r) => {
    finish = r;
  });
  const sent = new Promise((r) => {
    started = r;
  });
  const delayed = requestFitnessPlan(wasm, lease, basic.input, {
    generate: async () => {
      invoked++;
      started();
      return pending;
    },
  });
  await sent;
  current = false;
  finish({ status: 200, content: JSON.stringify(basic.response) });
  await assert.rejects(delayed, /thay đổi/);
  assert.equal(invoked, 1);
  console.log(
    cases.length +
      ' provider parity scenarios; UTF-16, invalid schema, stale before and after send passed',
  );
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
