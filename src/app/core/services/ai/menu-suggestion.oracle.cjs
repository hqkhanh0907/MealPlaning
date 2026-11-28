require('tsx/cjs');
require('@angular/compiler');
const { Injector, runInInjectionContext } = require('@angular/core');
const { AiGeneration } = require('./ai-generation.ts');
const { MenuSuggestionAi } = require('./menu-suggestion-ai.ts');

const totals = { calories: 1900.5, protein: 102.5, carbs: 100, fat: 32, fiber: 15 };
const dish = (i) => ({
  id: 'dish-' + i,
  name: 'Đậu "{{món}}" ' + i,
  meal_tag: i % 2 ? 'breakfast' : null,
  total_calories: 231.5,
  total_protein: 4.49,
  total_carbs: 5.5,
  total_fat: 0,
  total_fiber: 1.5,
});
const suggestion = (i, servings = 1.25) => ({
  dish_id: 'dish-' + i,
  servings,
  reason: '\uFEFF Lý do 🍲 \n',
});
const cases = [
  [[], []],
  [
    [dish(1), dish(2)],
    [suggestion(9), suggestion(2, 2.25), suggestion(1, 1.24)],
  ],
  [
    [dish(1), { ...dish(1), name: 'Tên sau' }],
    [suggestion(1), suggestion(1, 0.5)],
  ],
  [Array.from({ length: 81 }, (_, i) => dish(i)), [suggestion(80), suggestion(79)]],
  [[dish(2)], [suggestion(1)]],
];
async function main() {
  const corpus = [];
  for (const [index, [dishes, suggestions]] of cases.entries()) {
    const input = {
      date: '2026-11-28',
      mealType: ['breakfast', 'lunch', 'dinner', 'snack', 'lunch'][index],
      dishes,
      targets: index === 2 ? { ...totals, calories: 0, protein: 0 } : totals,
      currentTotals: { ...totals, calories: index === 3 ? 5000 : 400.25, protein: 20 },
    };
    const reply = { suggestions };
    let prompt = null,
      settings = null,
      count = 0;
    const ai = {
      generateText: async (text, options) => {
        prompt = text;
        settings = {
          feature: options.feature,
          instruction: options.systemInstruction,
          tokens: options.maxOutputTokens,
          timeout: options.timeoutMs,
        };
        count++;
        return reply;
      },
    };
    const injector = Injector.create({ providers: [{ provide: AiGeneration, useValue: ai }] });
    const service = runInInjectionContext(injector, () => new MenuSuggestionAi());
    let result = null,
      error = null;
    try {
      result = await service.suggest(input);
    } catch (e) {
      error = e.message;
    }
    corpus.push({ input, reply, prompt, settings, count, result, error });
    injector.destroy();
  }
  process.stdout.write(JSON.stringify(corpus));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
