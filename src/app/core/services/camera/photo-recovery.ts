import { InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import type { MealType } from '../../models/meal-plan.types';
import type { PhotoMealPortion } from '../../models/photo-meal';
import type { CapturedImage } from './camera-capture';

export interface PhotoContext {
  readonly ownerId: string;
  readonly date: string;
  readonly mealType: MealType;
}
export interface PendingPhoto extends PhotoContext {
  readonly captureId: string;
  readonly state: 'waiting' | 'ready';
  readonly requiresConfirmation: boolean;
}
export interface RecoverablePhoto extends PendingPhoto {
  readonly image: CapturedImage;
}
interface Owner {
  ownerId: string;
}
interface Selection extends Owner {
  captureId: string;
}
interface Permission extends Selection {
  confirmSameOwner: boolean;
}
export interface NativePhoto {
  capture(context: PhotoContext): Promise<{ captureId: string }>;
  pending(options: Owner): Promise<{ ownerId: string; items: PendingPhoto[] }>;
  read(options: Permission): Promise<RecoverablePhoto>;
  save(
    options: Permission & { mealType: MealType; portions: readonly PhotoMealPortion[] },
  ): Promise<void>;
  discard(options: Selection): Promise<void>;
}
const bridge = registerPlugin<NativePhoto>('MealPlanPhoto');
export const NATIVE_PHOTO = new InjectionToken<NativePhoto>('MealPlanPhoto', {
  providedIn: 'root',
  factory: () => ({
    capture: (options) => bridge.capture(options),
    pending: (options) => bridge.pending(options),
    read: (options) => bridge.read(options),
    save: (options) => bridge.save(options),
    discard: (options) => bridge.discard(options),
  }),
});
