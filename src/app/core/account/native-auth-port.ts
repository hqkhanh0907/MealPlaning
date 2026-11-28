import { registerPlugin } from '@capacitor/core';
import type { AccountAuthPort } from './account-auth-port';

export const nativeAuthPort = registerPlugin<Omit<AccountAuthPort, 'clear'>>('MealPlanAccount');
