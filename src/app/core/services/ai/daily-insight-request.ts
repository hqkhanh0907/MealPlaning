import { Capacitor } from '@capacitor/core';
import { loadedLeptosModule } from '../../leptos-module';
import { NUTRIENTS, type NutritionTotals } from '../../models/nutrition';
import {
  DAILY_INSIGHT_SYSTEM_INSTRUCTION,
  buildDailyInsightPrompt,
  dailyInsightResponseSchema,
  type BuildDailyInsightPromptInput,
  type DailyInsightResponse,
} from './prompts/daily-insight.prompt';

export type DailyInsightAiInput = BuildDailyInsightPromptInput;
export type DailyInsight = Readonly<DailyInsightResponse>;
interface DailyInsightRequest {
  readonly prompt: string;
  finish(tone: DailyInsight['tone'], title: string, body: string, action: string): DailyInsight;
  free(): void;
}
function metrics(totals: NutritionTotals): Float64Array {
  return Float64Array.from(NUTRIENTS, (key) => totals[key]);
}
function androidRequest(input: DailyInsightAiInput): DailyInsightRequest | null {
  const module = Capacitor.getPlatform() === 'android' ? loadedLeptosModule() : undefined;
  if (
    !module ||
    !('prepareDailyInsight' in module) ||
    typeof module.prepareDailyInsight !== 'function'
  )
    return null;
  return module.prepareDailyInsight(
    input.date,
    input.level,
    metrics(input.totals),
    metrics(input.logged),
    metrics(input.targets),
    input.workoutVolumeKg,
    input.workoutStreakWeeks,
  ) as DailyInsightRequest;
}
interface InsightOptions {
  feature: 'daily_insight';
  systemInstruction: string;
  schema: typeof dailyInsightResponseSchema;
  maxOutputTokens: number;
  timeoutMs: number;
}
export async function requestDailyInsight(
  input: DailyInsightAiInput,
  generate: (prompt: string, options: InsightOptions) => Promise<DailyInsightResponse>,
): Promise<DailyInsight> {
  const request = androidRequest(input);
  try {
    const response = await generate(request?.prompt ?? buildDailyInsightPrompt(input), {
      feature: 'daily_insight',
      systemInstruction: DAILY_INSIGHT_SYSTEM_INSTRUCTION,
      schema: dailyInsightResponseSchema,
      maxOutputTokens: 1024,
      timeoutMs: 30000,
    });
    if (request)
      return request.finish(response.tone, response.title, response.body, response.action);
    return {
      tone: response.tone,
      title: response.title.trim(),
      body: response.body.trim(),
      action: response.action.trim(),
    };
  } finally {
    request?.free();
  }
}
