import { Injectable, inject } from '@angular/core';
import { AiGeneration } from './ai-generation';
import {
  requestDailyInsight,
  type DailyInsightAiInput,
  type DailyInsight,
} from './daily-insight-request';

export type { DailyInsightAiInput, DailyInsight } from './daily-insight-request';
export { AiRequestError as DailyInsightError } from './ai-generation';

@Injectable({ providedIn: 'root' })
export class InsightAi {
  private readonly ai = inject(AiGeneration);
  get providerName(): ReturnType<AiGeneration['providerFor']> {
    return this.ai.providerFor('text');
  }
  generateDailyInsight(input: DailyInsightAiInput): Promise<DailyInsight> {
    return requestDailyInsight(input, (prompt, options) => this.ai.generateText(prompt, options));
  }
}
