const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { Module, createRequire } = require('node:module');
const { dirname, join, resolve } = require('node:path');
const root = resolve(__dirname, '../../..');
const app = createRequire(join(root, 'package.json'));
app('tsx/cjs');
app('@angular/compiler');
const { Injector, runInInjectionContext } = app('@angular/core');
const { AiGeneration } = app('./src/app/core/services/ai/ai-generation.ts');
function source() {
  const file = 'src/app/core/services/ai/meal-plan-ai.ts';
  const rev = process.env.CALENDAR_PROPOSAL_ORACLE_REVISION || 'eec67655';
  const text = execFileSync(
    'git',
    ['-C', process.env.CALENDAR_PROPOSAL_ORACLE_REPO || root, 'show', rev + ':' + file],
    { encoding: 'utf8' },
  );
  const ts = app('typescript'),
    m = new Module(resolve(root, file), module);
  m.filename = m.id;
  m.paths = Module._nodeModulePaths(dirname(m.filename));
  m._compile(
    ts.transpileModule(text, {
      compilerOptions: {
        experimentalDecorators: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText,
    m.filename,
  );
  return m.exports;
}
const keys = ['calories', 'protein', 'carbs', 'fat', 'fiber'];
const nutrients = (...v) => Object.fromEntries(keys.map((key, i) => [key, v[i] ?? 0]));
const dish = (id, kcal = 100, name = 'Phở bò') => ({
  id,
  name,
  meal_tag: null,
  total_calories: kcal,
  total_protein: 1.5,
  total_carbs: 2.25,
  total_fat: 0,
  total_fiber: 4,
});
const choice = (id = 'd', servings = 1, reason = ' \uFEFFĐủ đạm \n') => ({
  dish_id: id,
  meal_type: 'lunch',
  servings,
  reason,
});
const base = {
  date: '2026-11-29',
  targets: nutrients(1200, 90, 100, 50, 25),
  logged: nutrients(100, 10, 5, 1, 9),
  loggedMeals: ['breakfast'],
  dishes: [dish('d')],
};
const fixtures = [
  ['plain', base, [choice()]],
  ['no dishes', { ...base, dishes: [] }, []],
  ['unknown energy', { ...base, logged: { ...base.logged, calories: null } }, [choice()]],
  ['energy spent', { ...base, logged: { ...base.logged, calories: 1200 } }, [choice()]],
  ['all positive goals met', { ...base, targets: nutrients(0, 10, 5) }, [choice()]],
  [
    'unknown protein',
    { ...base, targets: nutrients(0, 10), logged: { ...base.logged, protein: null } },
    [choice()],
  ],
  [
    'no goals',
    { ...base, targets: nutrients(), logged: { ...base.logged, calories: null } },
    [choice()],
  ],
  ['over budget', { ...base, targets: nutrients(199) }, [choice()]],
  [
    'epsilon boundary',
    { ...base, dishes: [dish('d', 100 + 5e-9)], targets: nutrients(200) },
    [choice()],
  ],
  [
    'epsilon rejected',
    { ...base, dishes: [dish('d', 100 + 2e-8)], targets: nutrients(200) },
    [choice()],
  ],
  ['filter and round', base, [choice('absent'), choice('d', 1.25), choice('d', 1.249999)]],
  ['unusable response', base, [choice('absent')]],
  ['duplicate whitelisted ID', { ...base, dishes: [dish('d', 999), dish('d', 12)] }, [choice()]],
  [
    '80 rows',
    { ...base, dishes: Array.from({ length: 81 }, (_, i) => dish('d' + i, i)) },
    [choice('d80'), choice('d79')],
  ],
  [
    'UTF16',
    { ...base, date: 'a\uD800', dishes: [dish('👩‍🍳', 12, 'hạt\uDC00\uE000')] },
    [choice('👩‍🍳', 1, '\uFEFFok\uD800 ')],
  ],
  [
    'SQL float rounding',
    {
      ...base,
      logged: { ...base.logged, calories: 0 },
      targets: nutrients(1200.015, 11.005, 7.675, 0.125, 2.75),
    },
    [choice()],
  ],
  [
    'zero and no meals',
    { ...base, loggedMeals: [], targets: nutrients(-0, 2.625, Infinity, 1e22, 0) },
    [choice()],
  ],
  ['nonfinite dish', { ...base, dishes: [dish('d', NaN)] }, [choice()]],
];
function errorShape(e, budget) {
  return { message: e.message, budget };
}
async function oracle(mod) {
  const out = [];
  for (const [label, input, items] of fixtures) {
    const calls = [];
    const fake = {
      generateText: async (prompt, options) => {
        calls.push({
          prompt,
          feature: options.feature,
          timeoutMs: options.timeoutMs,
          maxOutputTokens: options.maxOutputTokens,
          system: options.systemInstruction,
        });
        return { items };
      },
    };
    const ai = runInInjectionContext(
      Injector.create({ providers: [{ provide: AiGeneration, useValue: fake }] }),
      () => new mod.MealPlanAi(),
    );
    let value, error;
    try {
      value = await ai.planDay(input);
    } catch (e) {
      error = errorShape(e, e instanceof mod.MealPlanBudgetError);
    }
    out.push({ label, value, error, calls });
  }
  return out;
}
const contexts = [
  null,
  { meal_slots: [] },
  {
    meal_slots: [
      {
        meal_type: 'snack',
        planned_dishes: [
          {
            id: 'abc\uD800',
            is_completed: 1,
            completed_at: '2026-08-01 01:23:45',
            ...nutrients(101.25, 5, 1, 2, 1),
            fiber: null,
          },
          { id: 'later', is_completed: 0, ...nutrients(999) },
        ],
      },
      {
        meal_type: 'lunch',
        planned_dishes: [
          { id: 'b', is_completed: 1, completed_at: null, ...nutrients(10.5, 1, 4, 1, 3) },
        ],
      },
      {
        meal_type: 'snack',
        planned_dishes: [
          { id: 'c', is_completed: 1, completed_at: 'yesterday', ...nutrients(2, 0, 0, 0, 0) },
        ],
      },
    ],
  },
];
async function main() {
  const old = source();
  const expected = await oracle(old),
    logs = contexts.map(old.loggedMealContext);
  assert.equal(expected[2].error.budget, true);
  assert.equal(expected[3].calls.length, 0);
  assert.equal(expected[13].value.length, 1);
  assert.deepEqual(logs[2].loggedMeals, ['snack', 'lunch']);
  assert.equal(logs[2].logged.fiber, null);
  if (process.argv[2] === '--capture') {
    console.log(JSON.stringify({ expected, logs }));
    return;
  }
  const dir = process.argv[2] || join(root, 'target/leptos-web');
  const wasm = await import(
    'data:text/javascript;base64,' +
      readFileSync(join(dir, 'healthmate_dashboard.js')).toString('base64')
  );
  await wasm.default({ module_or_path: readFileSync(join(dir, 'healthmate_dashboard_bg.wasm')) });
  assert.equal(
    typeof wasm.prepareCalendarDayProposal,
    'function',
    'Missing Rust calendar day proposal',
  );
  for (const [i, [label, input, items]] of fixtures.entries()) {
    const ref = expected[i];
    let request, value, error, prompt;
    try {
      request = wasm.prepareCalendarDayProposal(input);
      if (request) {
        prompt = request.prompt;
        value = request.finish({ items });
      } else value = [];
    } catch (e) {
      error = errorShape(e, e.code === 'meal_plan_budget');
    } finally {
      request?.free();
    }
    assert.deepEqual(
      { value, error, prompt },
      { value: ref.value, error: ref.error, prompt: ref.calls[0]?.prompt },
      label,
    );
  }
  for (const [i, ctx] of contexts.entries())
    assert.deepEqual(wasm.calendarLoggedMealContext(ctx), logs[i], 'logged context ' + i);
  console.log(
    fixtures.length +
      ' daily proposal and ' +
      contexts.length +
      ' logged-context fixtures match Angular.',
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
