import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import { AccountSession } from './account-session';
import { accountData, type DataPort } from './bound-data';

export interface FoodSeedCommand {
  op: 'seedFoodCatalog';
}
export interface FoodSeedCounts {
  ingredients: number;
  dishes: number;
}
type SeedResult =
  | { native: false }
  | { native: true; value: FoodSeedCounts; recoverRevision: boolean };

function counts(value: unknown): value is FoodSeedCounts {
  if (!value || typeof value !== 'object' || !('ingredients' in value) || !('dishes' in value))
    return false;
  return [value.ingredients, value.dishes].every(
    (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0,
  );
}

const preWriteErrors = new Set([
  'UNIMPLEMENTED',
  'seed_native_unavailable',
  'seed_invalid_request',
  'seed_session_required',
  'seed_session_changed',
  'seed_session_revoked',
]);
const native = registerPlugin<DataPort<FoodSeedCommand>>('MealPlanSeed');
export const SEED_PORT = new InjectionToken<DataPort<FoodSeedCommand>>('MealPlanSeed', {
  providedIn: 'root',
  factory: () => ({ binding: (o) => native.binding(o), apply: (o) => native.apply(o) }),
});
@Injectable({ providedIn: 'root' })
export class SeedData {
  private readonly account = inject(AccountSession);
  private readonly port = inject(SEED_PORT);
  readonly binding = this.account.dataBinding;
  private unconfirmedBinding: string | null = null;

  assertBinding(expected: string | null): void {
    if (!expected || this.binding() !== expected) throw Error('Seed account changed.');
  }
  async run(expected: string | null, onUnconfirmed?: () => void): Promise<SeedResult> {
    this.assertBinding(expected);
    const owner = this.account.current();
    let mayHaveChanged = false;
    const tracked: DataPort<FoodSeedCommand> = {
      binding: (request) => this.port.binding(request),
      apply: async (request) => {
        try {
          const reply = await this.port.apply(request);
          mayHaveChanged =
            !counts(reply.value) || reply.value.ingredients > 0 || reply.value.dishes > 0;
          return reply;
        } catch (error) {
          const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
          mayHaveChanged = typeof code !== 'string' || !preWriteErrors.has(code);
          throw error;
        }
      },
    };
    try {
      const result = await accountData<unknown, FoodSeedCommand>(
        () => (this.binding() === expected ? owner : null),
        { op: 'seedFoodCatalog' },
        tracked,
        'seed',
        this.account.nativeGeneration(),
      );
      this.assertBinding(expected);
      if (!result.native) {
        if (this.unconfirmedBinding === expected)
          throw Error('Native seed confirmation unavailable.');
        return result;
      }
      if (!counts(result.value)) throw Error('Invalid native seed counts.');
      const recoverRevision = this.unconfirmedBinding === expected;
      this.unconfirmedBinding = null;
      return { ...result, value: result.value, recoverRevision };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      const accessChanged =
        (typeof code === 'string' && code.startsWith('seed_session_')) ||
        (error instanceof Error &&
          (error.message === 'Seed account changed.' ||
            error.message === 'Seed account required.'));
      if (mayHaveChanged && this.binding() === expected && !accessChanged) {
        this.unconfirmedBinding = expected;
        onUnconfirmed?.();
      }
      throw error;
    }
  }
}
