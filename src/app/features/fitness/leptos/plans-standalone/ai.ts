import type { FitnessAiInput } from '../../../../core/services/ai/fitness-ai';
import type { AiTrainingPlanDraft } from '../../../../core/models/fitness.types';
import { originalText, serializeForRust } from '../../../../core/leptos-text';
import {
  generateAndroidGroq,
  groqTextMessages,
  NativeGroqError,
  type GroqLease,
  type NativeGroq,
} from '../../../../core/services/ai/groq-platform';
import { groqGenerationError } from '../../../../core/services/ai/dashboard-groq';
import { aiTrainingPlanResponseSchema } from '../../../../core/services/ai/prompts/training-plan.prompt';

export interface TrainingAiModule {
  prepareTrainingPlan(input: string): {
    wire(): string;
    finish(validated: string): string;
    free(): void;
  };
}

export async function requestFitnessPlan(
  wasm: TrainingAiModule,
  lease: GroqLease,
  input: FitnessAiInput,
  native?: Pick<NativeGroq, 'generate'>,
): Promise<AiTrainingPlanDraft> {
  if (!lease.isCurrent()) throw new NativeGroqError('groq_session_changed');
  const request = wasm.prepareTrainingPlan(serializeForRust(input));
  try {
    const options = JSON.parse(request.wire()) as {
      prompt: string;
      system: string;
      feature: string;
      timeoutMs: number;
      maxOutputTokens: number;
    };
    const response = await generateAndroidGroq(
      {
        name: options.feature,
        schema: aiTrainingPlanResponseSchema,
        messages: groqTextMessages(originalText(options.prompt), options.system),
        timeoutMs: options.timeoutMs,
        maxOutputTokens: options.maxOutputTokens,
      },
      lease,
      native,
      wasm,
    ).catch((error: unknown) => {
      throw groqGenerationError(error);
    });
    if (!lease.isCurrent()) throw new NativeGroqError('groq_session_changed');
    return JSON.parse(request.finish(serializeForRust(response)), (_key, field: unknown) =>
      typeof field === 'string' ? originalText(field) : field,
    ) as AiTrainingPlanDraft;
  } finally {
    request.free();
  }
}
