import type { FoodImageAnalysisItem } from '../../models/photo-meal';
import { AiRequestError } from './ai-request-error';
import type { GroqMessage } from './groq-platform';
import {
  buildFoodImagePrompt,
  foodImageResponseSchema,
  type FoodImageResponse,
} from './prompts/food-image-analysis.prompt';

export interface FoodImage {
  readonly mimeType: string;
  readonly data: string;
}
export interface FoodImageAnalysisResult {
  readonly overallConfidence: 'high' | 'medium' | 'low';
  readonly imageQualityWarning: string | null;
  readonly items: readonly FoodImageAnalysisItem[];
}
export function foodPhotoMessages(prompt: string, image: FoodImage): GroqMessage[] {
  return [
    {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } },
      ],
    },
  ];
}
export async function requestFoodPhoto(
  image: FoodImage,
  mealContext: string,
  generate: (
    prompt: string,
    image: FoodImage,
    schema: typeof foodImageResponseSchema,
  ) => Promise<FoodImageResponse>,
): Promise<FoodImageAnalysisResult> {
  const response = await generate(
    buildFoodImagePrompt(mealContext),
    image,
    foodImageResponseSchema,
  );
  if (!response.items.length)
    throw new AiRequestError('Chưa nhận diện được món ăn. Hãy thử ảnh khác.');
  return {
    overallConfidence: response.overall_confidence,
    imageQualityWarning: response.image_quality_warning?.trim() || null,
    items: response.items.map((item) => ({
      name: item.name.trim(),
      estimatedGrams: item.estimated_grams,
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fat: item.fat,
      fiber: item.fiber,
      confidence: item.confidence,
      warning: item.warning?.trim() || null,
    })),
  };
}
