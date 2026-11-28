const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Module } = require('node:module');
const path = require('node:path');
require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext } = require('@angular/core');
const { AiGeneration } = require('./ai-generation.ts');

function source() {
  const revision = process.env.DAILY_INSIGHT_ORACLE_REVISION;
  if (!revision) return require('./insight-ai.ts');
  const root = path.resolve(__dirname, '../../../../..');
  const ts = require('typescript');
  function load(file, overrides = {}) {
    const relative = 'src/app/core/services/ai/' + file;
    const raw = execFileSync('git', ['-C', root, 'show', revision + ':' + relative], {
      encoding: 'utf8',
    });
    const m = new Module(path.join(root, relative), module);
    m.filename = m.id;
    m.paths = Module._nodeModulePaths(path.dirname(m.filename));
    const original = m.require.bind(m);
    m.require = (id) => overrides[id] ?? original(id);
    m._compile(
      ts.transpileModule(raw, {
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
  return load('insight-ai.ts', {
    './prompts/daily-insight.prompt': load('prompts/daily-insight.prompt.ts'),
  });
}

async function main() {
  const { InsightAi } = source();
  const fields = ['calories', 'protein', 'carbs', 'fat', 'fiber'];
  const totals = (values) => Object.fromEntries(fields.map((k, i) => [k, values[i]]));
  const number = (v) => (typeof v === 'string' ? Number(v) : v);
  const fixtures = [
    ['beginner', [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, -3, 0, 0], 0, 0],
    [
      'intermediate',
      [905.5, 21.499999999999996, 110.55, -1.5, 5],
      [98.25, 7.5, 0.5, 6.1, 2],
      [2100, 107.5, 4.5, 50, -1],
      642.5,
      3,
    ],
    ['advanced', [1e21, 4.99, -11.5, 0, 2], [0, 0, 0, 0, 0], [1e21, 1, 1, 1, 1], 1234567.005, 1e21],
    [
      'beginner',
      ['NaN', 'Infinity', '-Infinity', 0, 0],
      [1, 2, 3, 4, 5],
      ['Infinity', 'NaN', '-Infinity', 5, 6],
      '-0',
      0,
    ],
    ['advanced', [1, 2, 3, 4, 5], [5, 4, 3, 2, 1], [1, 1, 1, 1, 1], 'Infinity', 'NaN'],
    [
      'intermediate',
      [-0.5, -1.5, 1.5, 1e20, 1e-20],
      [1.005, 1e-5, 9.499, 10.5, 2],
      [1, 2, 3, 4, 5],
      -999.995,
      -2,
    ],
    ['beginner', [1, 2, 3, 4, 5], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5], 1e-10, '-Infinity'],
  ];
  for (const volume of [
    0.005,
    -0.005,
    2.675,
    -2.675,
    0.014999999999999998,
    1000.005,
    Number.MAX_SAFE_INTEGER,
    1e20,
    1e21,
    1000000000000000128,
    Number.MAX_VALUE,
    Number.MIN_VALUE,
  ]) {
    fixtures.push(['advanced', [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], volume, 1]);
  }
  const data = [];
  for (const [level, p, l, t, volume, streak] of fixtures) {
    const date = '2026-11-28',
      input = {
        date,
        level,
        totals: totals(p.map(number)),
        logged: totals(l.map(number)),
        targets: totals(t.map(number)),
        workoutVolumeKg: number(volume),
        workoutStreakWeeks: number(streak),
      };
    let prompt;
    const gen = {
      providerFor: () => 'Groq',
      generateText: async (text, opts) => {
        prompt = text;
        assert.equal(opts.feature, 'daily_insight');
        assert.equal(opts.maxOutputTokens, 1024);
        assert.equal(opts.timeoutMs, 30000);
        return opts.schema.parse({
          tone: 'info',
          title: '  Đã ghi  ',
          body: ' Lịch ăn hôm nay ',
          action: '\tXem bữa trưa\t',
        });
      },
    };
    const injector = Injector.create({ providers: [{ provide: AiGeneration, useValue: gen }] });
    const ai = runInInjectionContext(injector, () => new InsightAi());
    const reply = await ai.generateDailyInsight(input);
    assert.deepEqual(reply, {
      tone: 'info',
      title: 'Đã ghi',
      body: 'Lịch ăn hôm nay',
      action: 'Xem bữa trưa',
    });
    data.push({ date, level, p, l, t, volume, streak, prompt });
  }
  console.log(JSON.stringify(data));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
