const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { Module, createRequire } = require('node:module');
const { resolve, dirname, join } = require('node:path');
const root = resolve(__dirname, '../../..');
const app = createRequire(join(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');

function angular() {
  const file = 'src/app/core/stores/calendar.store.ts';
  const at = process.env.CALENDAR_HYDRATION_ORACLE_REVISION || '6eadc7fb';
  const ts = app('typescript');
  const src = execFileSync(
    'git',
    ['-C', process.env.CALENDAR_HYDRATION_ORACLE_REPO || root, 'show', at + ':' + file],
    { encoding: 'utf8' },
  );
  const m = new Module(resolve(root, file), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(dirname(m.filename));
  m._compile(
    ts.transpileModule(src, {
      compilerOptions: {
        experimentalDecorators: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText,
    m.filename,
  );
  return m.exports.CalendarStore.prototype;
}
const dates = Array.from({ length: 7 }, (_, n) => '2026-11-' + (23 + n));
const day = { date: dates[0], id: 'original', target_calories: 0, meal_slots: [] };
const plans = [
  {
    ...day,
    meal_slots: [
      {
        planned_dishes: [
          { is_completed: 1, effective_calories: 33.375 },
          { is_completed: 0, effective_calories: 99.625 },
          { is_completed: 1, effective_calories: null },
        ],
      },
    ],
  },
  {
    ...day,
    date: dates[1],
    target_calories: 999,
    meal_slots: [{ planned_dishes: [{ is_completed: 0, effective_calories: -4 }] }],
  },
  { ...day, date: dates[1], target_calories: 1055.5 },
  { ...day, date: dates[2], target_calories: -1 },
  {
    ...day,
    date: dates[4],
    target_calories: 90,
    meal_slots: [{ planned_dishes: [{ is_completed: 0, effective_calories: 0 }] }],
  },
];
async function run(mode, scenario, original, wasm) {
  let tick = 3,
    date = dates[0],
    target = scenario.target ?? 1800,
    view = 'week';
  const calls = [];
  const published = [];
  let reads = 0;
  function change(step) {
    if (step !== scenario.after) return;
    if (scenario.change === 'date') date = dates[2];
    if (scenario.change === 'tick') tick++;
    if (scenario.change === 'target') target = 1200;
    if (scenario.change === 'view') view = 'day';
  }
  async function findDay() {
    const step = 'read' + ++reads;
    calls.push(step);
    change(step);
    if (scenario.fail === step) throw Error('SQLite read failed');
    return scenario.missing === true || scenario.missing === reads ? null : day;
  }
  async function createDay() {
    calls.push('create');
    change('create');
    if (scenario.fail === 'create') throw Error('SQLite create failed');
    return day;
  }
  async function range(start, end) {
    calls.push(['range', start, end]);
    change('range');
    if (scenario.fail === 'range') throw Error('SQLite range failed');
    return plans;
  }
  let error;
  const expectedTarget = target;
  try {
    if (!wasm) {
      const store = {
        currentDate: () => date,
        invalidationTick: () => tick,
        weekStart: () => date,
        currentView: () => view,
        profileStore: { profile: () => ({ target_calories: target }) },
        dayPlanRepo: { findByDate: findDay, getOrCreateForDate: createDay, findByDateRange: range },
        dayPlan: { set: (v) => published.push(v) },
        weekTotals: { set: (v) => published.push(v) },
      };
      if (mode === 'day') await original.hydrateDayPlan.call(store, dates[0], 3);
      else await original.hydrateWeek.call(store, dates, expectedTarget, 3);
    } else {
      await wasm.hydrateAndroidCalendar(mode, dates, expectedTarget, (op, value) => {
        switch (op) {
          case 'current':
            return (
              tick === 3 &&
              date === dates[0] &&
              (mode === 'day' || (view === 'week' && target === expectedTarget))
            );
          case 'read':
            return findDay();
          case 'create':
            return createDay();
          case 'range':
            return range(dates[0], dates[6]);
          case 'publish':
            published.push(value);
            return;
          default:
            throw Error('Unexpected operation ' + op);
        }
      });
    }
  } catch (e) {
    error = e.message;
  }
  return { calls, published, error };
}
async function main(dir) {
  const original = angular();
  const cases = [
    ['day', {}],
    ['day', { missing: 1 }],
    ['day', { missing: true }],
    ['day', { fail: 'read1' }],
    ['day', { missing: 1, fail: 'create' }],
    ['day', { missing: 1, fail: 'read2' }],
    ['day', { missing: 1, after: 'read1', change: 'date' }],
    ['day', { missing: 1, after: 'create', change: 'tick' }],
    ['day', { missing: 1, after: 'read2', change: 'date' }],
    ['week', {}],
    ['week', { target: -1 }],
    ['week', { target: -0 }],
    ['week', { after: 'range', change: 'view' }],
    ['week', { after: 'range', change: 'target' }],
    ['week', { after: 'range', change: 'tick' }],
    ['week', { after: 'range', change: 'date' }],
    ['week', { fail: 'range' }],
  ];
  const expected = [];
  for (const [mode, scenario] of cases) expected.push(await run(mode, scenario, original));
  assert.equal(expected[9].published[0][0].loggedCal, 33.375);
  assert.equal(expected[9].published[0][0].dotCount, 3);
  assert.equal(expected[9].published[0][1].targetCal, 1055.5);
  assert.equal(expected[2].error, "CalendarStore: failed to hydrate day plan for '2026-11-23'");
  const js = readFileSync(join(dir, 'healthmate_dashboard.js'), 'utf8');
  const wasm = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  await wasm.default({ module_or_path: readFileSync(join(dir, 'healthmate_dashboard_bg.wasm')) });
  assert.equal(
    typeof wasm.hydrateAndroidCalendar,
    'function',
    'Missing Android calendar coordinator',
  );
  for (const [i, [mode, scenario]] of cases.entries())
    assert.deepEqual(
      await run(mode, scenario, original, wasm),
      expected[i],
      mode + ' ' + JSON.stringify(scenario),
    );
  console.log(cases.length + ' calendar hydration cases match the original Angular store.');
}
main(process.argv[2] || join(root, 'target/leptos-web')).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
