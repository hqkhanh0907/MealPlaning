import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { loadedLeptosModule } from '../../leptos-module';
import type { DayPlanWithSlots } from '../../models/meal-plan.types';
import { AiGeneration } from './ai-generation';
import {
  calendarDayOptions,
  linkedMealContext,
  requestCalendarDay,
  type MealPlanAiDayInput,
  type MealPlanAiSuggestion,
} from './calendar-day-request';

export {
  MealPlanBudgetError,
  type MealPlanAiDayInput,
  type MealPlanAiSuggestion,
} from './calendar-day-request';
export function loggedMealContext(
  day: DayPlanWithSlots | null,
): ReturnType<typeof linkedMealContext> {
  return linkedMealContext(
    day,
    Capacitor.getPlatform() === 'android' ? loadedLeptosModule() : undefined,
  );
}
@Injectable({ providedIn: 'root' })
export class MealPlanAi {
  private readonly ai = inject(AiGeneration);
  planDay(input: MealPlanAiDayInput): Promise<readonly MealPlanAiSuggestion[]> {
    return requestCalendarDay(
      input,
      (prompt) => this.ai.generateText(prompt, calendarDayOptions),
      Capacitor.getPlatform() === 'android' ? loadedLeptosModule() : undefined,
    );
  }
}
