import type { z } from 'zod';
import { loadedLeptosModule } from '../../../../core/leptos-module';
import type { DayPlanWithSlots } from '../../../../core/models/meal-plan.types';
import {
  calendarDayOptions,
  linkedMealContext,
  requestCalendarDay,
  type MealPlanAiDayInput,
  type MealPlanAiSuggestion,
} from '../../../../core/services/ai/calendar-day-request';
import {
  calendarMenuOptions,
  requestCalendarMenu,
  type MenuSuggestion,
  type MenuSuggestionAiInput,
} from '../../../../core/services/ai/calendar-menu-request';
import {
  dashboardGroqStatus,
  groqGenerationError,
} from '../../../../core/services/ai/dashboard-groq';
import {
  generateAndroidGroq,
  groqTextMessages,
  rawGroq,
  type NativeGroq,
  type GroqLease,
} from '../../../../core/services/ai/groq-platform';

export const calendarAiStatus = dashboardGroqStatus;

export function loggedMealContext(
  day: DayPlanWithSlots | null,
): ReturnType<typeof linkedMealContext> {
  return linkedMealContext(day, loadedLeptosModule());
}

async function generate<T>(
  lease: GroqLease,
  prompt: string,
  options: {
    feature: string;
    systemInstruction: string;
    schema: z.ZodType<T>;
    maxOutputTokens: number;
    timeoutMs: number;
  },
  native: Pick<NativeGroq, 'generate'>,
): Promise<T> {
  try {
    return await generateAndroidGroq(
      {
        name: options.feature,
        schema: options.schema,
        messages: groqTextMessages(prompt, options.systemInstruction),
        timeoutMs: options.timeoutMs,
        maxOutputTokens: options.maxOutputTokens,
      },
      lease,
      native,
    );
  } catch (error) {
    throw groqGenerationError(error);
  }
}

export function calendarMenuProposal(
  lease: GroqLease,
  input: MenuSuggestionAiInput,
  native: Pick<NativeGroq, 'generate'> = rawGroq,
): Promise<readonly MenuSuggestion[]> {
  return requestCalendarMenu(
    input,
    (prompt) => generate(lease, prompt, calendarMenuOptions, native),
    Promise.resolve(loadedLeptosModule() ?? null),
  );
}

export function calendarDayProposal(
  lease: GroqLease,
  input: MealPlanAiDayInput,
  native: Pick<NativeGroq, 'generate'> = rawGroq,
): Promise<readonly MealPlanAiSuggestion[]> {
  return requestCalendarDay(
    input,
    (prompt) => generate(lease, prompt, calendarDayOptions, native),
    loadedLeptosModule(),
  );
}
