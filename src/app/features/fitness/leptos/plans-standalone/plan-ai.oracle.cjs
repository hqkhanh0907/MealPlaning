const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { Module } = require('node:module'),
  { execFileSync } = require('node:child_process');
require('tsx/cjs');
require('@angular/compiler');
const ts = require('typescript');
const { Injector, runInInjectionContext } = require('@angular/core');
const root = path.resolve(__dirname, '../../../../../..'),
  rel = 'src/app/core/services/ai/fitness-ai.ts';
const { AiGeneration } = require(path.join(root, 'src/app/core/services/ai/ai-generation.ts'));
const old = execFileSync(
  'git',
  [
    '-C',
    process.env.FITNESS_PLANS_ORACLE_REPO || root,
    'show',
    'a34dd49b47155fed009bf853db052819faef74fb:' + rel,
  ],
  { encoding: 'utf8' },
);
const m = new Module(path.join(root, rel), module);
m.filename = m.id;
m.paths = Module._nodeModulePaths(path.dirname(m.id));
m._compile(
  ts.transpileModule(old, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText,
  m.id,
);
const { FitnessAi } = m.exports;
const exercise = (id, name, gear = 'Bodyweight') => ({
  id,
  name,
  name_vi: id === 'push-up' ? 'Hít đất' : null,
  muscle_group: 'chest',
  category: 'compound',
  equipment: gear,
});
const stock = [
  exercise('push-up', 'Push'),
  exercise('side-plank', 'Side plank'),
  exercise('dumbbell-floor-press', 'Floor', 'dumbbell'),
];
const prefs = {
  age: 35,
  weekdays: [1, 4],
  minutes: 60,
  equipment: ['bodyweight', 'dumbbell'],
  avoid: [],
  frequency: null,
  familiarVolume: false,
};
const ex = {
  exercise_id: 'push-up',
  sets: 3,
  reps_min: 8,
  reps_max: 12,
  rest_seconds: 90,
  notes: '  Mẫu  ',
};
const days = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
  day_of_week: d,
  name: '  Ngày ' + d + ' ',
  is_rest_day: d !== 1 && d !== 4,
  exercises: d === 1 || d === 4 ? [{ ...ex }] : [],
}));
const response = {
  name: ' Giáo án ',
  description: ' Mô tả ',
  frequency: 3,
  rationale: ' Vì lịch ',
  days,
};
const input = { profile: null, exercises: stock, progress: null };
const many = Array.from({ length: 86 }, (_, i) => exercise('local-' + i, 'Bài ' + i, null));
const cases = [
  ['empty candidates', { ...input, exercises: [] }, response],
  ['basic', input, response],
  [
    'empty Vietnamese name, missing equipment',
    { ...input, exercises: stock.map((e) => ({ ...e, name_vi: '', equipment: null })) },
    response,
  ],
  [
    'weekly volume and Vietnamese rounding',
    {
      ...input,
      profile: { fitness_level: 'intermediate' },
      progress: { currentWeekVolume: 1234.565, workoutStreakWeeks: 3 },
    },
    response,
  ],
  ['manual catalog ordering and cap', { ...input, exercises: [...stock, ...many] }, response],
  [
    'equipment before cap',
    { ...input, preferences: prefs, exercises: [...many, ...stock] },
    response,
  ],
  ['valid weekday and frequency', { ...input, preferences: { ...prefs, frequency: 2 } }, response],
  ['underage', { ...input, preferences: { ...prefs, age: 17 } }, response],
  ['missing age', { ...input, preferences: { ...prefs, age: null } }, response],
  ['unknown gear', { ...input, preferences: { ...prefs, equipment: null } }, response],
  ['unclear avoidance', { ...input, preferences: { ...prefs, avoid: 'unclear' } }, response],
  ['single weekday', { ...input, preferences: { ...prefs, weekdays: [4] } }, response],
  [
    'no allowed exercises',
    { ...input, preferences: { ...prefs, equipment: [], avoid: ['push-up', 'side-plank'] } },
    response,
  ],
  [
    'unknown exercise with preferences',
    { ...input, preferences: prefs },
    {
      ...response,
      days: days.map((d) =>
        d.day_of_week === 1 ? { ...d, exercises: [{ ...ex, exercise_id: 'unknown' }] } : d,
      ),
    },
  ],
  [
    'unknown exercise without preferences',
    input,
    {
      ...response,
      days: days.map((d) =>
        d.day_of_week === 1 ? { ...d, exercises: [{ ...ex, exercise_id: 'unknown' }, ex] } : d,
      ),
    },
  ],
  [
    'single training day',
    input,
    {
      ...response,
      days: days.map((d) => (d.day_of_week === 4 ? { ...d, is_rest_day: true, exercises: [] } : d)),
    },
  ],
  ['duplicate day', input, { ...response, days: [days[1], ...days.slice(1)] }],
  [
    'duplicate exercise',
    input,
    {
      ...response,
      days: days.map((d) => (d.day_of_week === 4 ? { ...d, exercises: [ex, ex] } : d)),
    },
  ],
  [
    'rest day contains exercise',
    input,
    { ...response, days: days.map((d) => (d.day_of_week === 0 ? { ...d, exercises: [ex] } : d)) },
  ],
  ['day outside availability', { ...input, preferences: { ...prefs, weekdays: [2, 5] } }, response],
  [
    'white notes',
    { ...input, preferences: prefs },
    {
      ...response,
      days: days.map((d) => ({
        ...d,
        exercises: d.exercises.map((e) => ({ ...e, notes: '\uFEFF  ' })),
      })),
    },
  ],
];
async function run() {
  const rows = [];
  for (const [label, input, response] of cases) {
    let request = null,
      draft = null,
      error = null;
    const generateText = async (prompt, options) => {
      request = {
        prompt,
        system: options.systemInstruction,
        feature: options.feature,
        timeoutMs: options.timeoutMs,
        maxOutputTokens: options.maxOutputTokens,
      };
      return options.schema.parse(response);
    };
    const injector = Injector.create({
      providers: [{ provide: AiGeneration, useValue: { generateText } }],
    });
    const ai = runInInjectionContext(injector, () => new FitnessAi());
    try {
      draft = await ai.generateTrainingPlan(input);
    } catch (e) {
      error = e.message;
    }
    rows.push({ label, input, response, expected: { request, draft, error } });
  }
  if (process.argv.includes('--cases')) process.stdout.write(JSON.stringify(rows));
  else {
    const data = JSON.parse(fs.readFileSync(0, 'utf8'));
    assert.equal(data.length, rows.length);
    rows.forEach((r, i) => assert.deepEqual(data[i], r.expected, r.label));
    console.log(rows.length + ' original training AI cases matched');
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
