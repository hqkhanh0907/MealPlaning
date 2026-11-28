import { ZodError } from 'zod';
import { AiRequestError, providerHttpMessage } from './ai-request-error';
import {
  requestDailyInsight,
  type DailyInsight,
  type DailyInsightAiInput,
} from './daily-insight-request';
import {
  requestFoodPhoto,
  foodPhotoMessages,
  type FoodImage,
  type FoodImageAnalysisResult,
} from './food-photo-request';
import {
  generateAndroidGroq,
  GroqHttpFailure,
  NativeGroqError,
  rawGroq,
  groqTextMessages,
  type GroqLease,
  type NativeGroq,
} from './groq-platform';

export async function dashboardGroqStatus(
  ownerId: string,
  native: Pick<NativeGroq, 'status'> = rawGroq,
): Promise<boolean> {
  try {
    return (await native.status({ ownerId })).configured;
  } catch {
    return false;
  }
}
export function groqGenerationError(error: unknown): Error {
  if (error instanceof NativeGroqError) return new AiRequestError(error.message);
  if (error instanceof GroqHttpFailure)
    return new AiRequestError(providerHttpMessage('Groq', error.status));
  if (error instanceof SyntaxError || error instanceof ZodError)
    return new AiRequestError('Groq trả về kết quả không hợp lệ. Hãy thử lại.');
  return error instanceof Error ? error : new AiRequestError(providerHttpMessage('Groq', 500));
}
export async function dashboardGroqInsight(
  lease: GroqLease,
  input: DailyInsightAiInput,
  native: Pick<NativeGroq, 'generate'> = rawGroq,
): Promise<DailyInsight> {
  try {
    return await requestDailyInsight(input, (prompt, opts) =>
      generateAndroidGroq(
        {
          name: opts.feature,
          schema: opts.schema,
          messages: groqTextMessages(prompt, opts.systemInstruction),
          timeoutMs: opts.timeoutMs,
          maxOutputTokens: opts.maxOutputTokens,
        },
        lease,
        native,
      ),
    );
  } catch (error) {
    throw groqGenerationError(error);
  }
}
export async function dashboardGroqPhoto(
  lease: GroqLease,
  image: FoodImage,
  context = 'meal',
  native: Pick<NativeGroq, 'generate'> = rawGroq,
): Promise<FoodImageAnalysisResult> {
  try {
    return await requestFoodPhoto(image, context, (prompt, picture, schema) =>
      generateAndroidGroq(
        {
          name: 'food_photo_analysis',
          schema,
          messages: foodPhotoMessages(prompt, picture),
          timeoutMs: 60000,
        },
        lease,
        native,
      ),
    );
  } catch (error) {
    throw groqGenerationError(error);
  }
}
