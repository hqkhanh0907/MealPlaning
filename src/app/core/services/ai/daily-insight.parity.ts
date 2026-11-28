import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { loadLeptosModule } from '../../leptos-module';
import { AiGeneration } from './ai-generation';
import { InsightAi, type DailyInsight, type DailyInsightAiInput } from './insight-ai';

interface WasmExports {
  prepareDailyInsight: (...args: unknown[]) => unknown;
  DailyInsightRequest: { prototype: { finish: (...args: string[]) => DailyInsight } };
}

describe('Daily insight through the Android WebView module', () => {
  const totals = { calories: 450.5, protein: 20.5, carbs: -0.5, fat: 0, fiber: 3.5 };
  const input: DailyInsightAiInput = {
    date: '2026-11-28',
    level: 'beginner',
    totals,
    logged: totals,
    targets: totals,
    workoutVolumeKg: 642.5,
    workoutStreakWeeks: 2,
  };
  it('uses the real WASM response projection and calls the same provider once per request', async () => {
    const wasm = (await loadLeptosModule()) as unknown as WasmExports;
    expect(typeof wasm.prepareDailyInsight).toBe('function');
    const finish = spyOn(wasm.DailyInsightRequest.prototype, 'finish').and.callThrough();
    const platform = spyOn(Capacitor, 'getPlatform').and.returnValue('web');
    const result = {
      tone: 'warning',
      title: '\uFEFF Nhanh 🧪 \uD800  ',
      body: '\u00a0 Ăn đúng bữa \u00a0',
      action: ' \u0085 thử \uDC00 ',
    };
    const generateText = jasmine.createSpy('generateText').and.resolveTo(result);
    TestBed.configureTestingModule({
      providers: [{ provide: AiGeneration, useValue: { generateText, providerFor: () => 'Groq' } }],
    });
    const service = TestBed.inject(InsightAi);
    const sample = {
      ...input,
      date: '2026-11-28\uD800🍱\uE000',
      workoutVolumeKg: -0,
      workoutStreakWeeks: Infinity,
      targets: { ...totals, fat: Infinity, calories: NaN },
    };
    const expected = await service.generateDailyInsight(sample);
    expect(finish).not.toHaveBeenCalled();
    platform.and.returnValue('android');
    const pending = service.generateDailyInsight(sample);
    expect(generateText.calls.count()).toBe(2);
    expect(await pending).toEqual(expected);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(generateText.calls.argsFor(1)).toEqual(generateText.calls.argsFor(0));
    expect(generateText.calls.argsFor(1)[0]).toContain(sample.date);
    expect(expected.title).toBe('Nhanh 🧪 \uD800');
    expect(expected.action).toBe('\u0085 thử \uDC00');
    expect(service.providerName).toBe('Groq');
  });

  it('preserves validation and provider failures without issuing a second call', async () => {
    const wasm = (await loadLeptosModule()) as unknown as WasmExports;
    const finish = spyOn(wasm.DailyInsightRequest.prototype, 'finish').and.callThrough();
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const failure = Error('Synthetic provider timeout');
    const generateText = jasmine.createSpy('generateText').and.rejectWith(failure);
    TestBed.configureTestingModule({
      providers: [{ provide: AiGeneration, useValue: { generateText } }],
    });
    const service = TestBed.inject(InsightAi);
    await expectAsync(service.generateDailyInsight(input)).toBeRejectedWith(failure);
    const options = generateText.calls.mostRecent().args[1];
    expect(
      options.schema.safeParse({ tone: 'info', title: '', body: 'ok', action: 'ok' }).success,
    ).toBeFalse();
    expect(
      options.schema.safeParse({ tone: 'warning', title: 'ok', body: 'ok', action: 'ok', other: 1 })
        .success,
    ).toBeFalse();
    expect(options.maxOutputTokens).toBe(1024);
    expect(options.timeoutMs).toBe(30000);
    expect(generateText).toHaveBeenCalledTimes(1);
    expect(finish).not.toHaveBeenCalled();
  });
});
