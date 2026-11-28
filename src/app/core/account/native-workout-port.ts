import { registerPlugin } from '@capacitor/core';
import type { DataPort } from './bound-data';

export const nativeWorkoutPort = registerPlugin<DataPort<object>>('MealPlanWorkout');
