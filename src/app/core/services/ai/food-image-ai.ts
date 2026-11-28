import { Injectable, inject } from '@angular/core';
import type { CapturedImage } from '../camera/camera-capture';
import { AiGeneration } from './ai-generation';
import { requestFoodPhoto, type FoodImageAnalysisResult } from './food-photo-request';

export type { FoodImageAnalysisItem } from '../../models/photo-meal';
export type { FoodImageAnalysisResult } from './food-photo-request';

@Injectable({ providedIn: 'root' })
export class FoodImageAi {
  private readonly ai = inject(AiGeneration);
  analyzeMealPhoto(image: CapturedImage, mealContext = 'meal'): Promise<FoodImageAnalysisResult> {
    return requestFoodPhoto(image, mealContext, (prompt, picture, schema) =>
      this.ai.generatePhoto(prompt, picture, schema),
    );
  }
}
