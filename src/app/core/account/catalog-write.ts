import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import type {
  CreateIngredientInput,
  UpdateIngredientInput,
} from '../repositories/ingredient.repository';
import type { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { accountData, type DataPort } from './bound-data';

export type CatalogMutation =
  | { op: 'insertIngredient'; id: string; data: CreateIngredientInput }
  | { op: 'updateIngredient'; id: string; data: UpdateIngredientInput }
  | { op: 'deleteIngredient'; id: string };

const plugin = registerPlugin<DataPort<CatalogMutation>>('MealPlanCatalog');
export const CATALOG_WRITE_PORT = new InjectionToken<DataPort<CatalogMutation>>('MealPlanCatalog', {
  providedIn: 'root',
  factory: () => ({
    binding: (request) => plugin.binding(request),
    apply: (request) => plugin.apply(request),
  }),
});

@Injectable({ providedIn: 'root' })
export class CatalogWrite {
  private readonly session = inject(AccountSession);
  private readonly port = inject(CATALOG_WRITE_PORT);

  async run<T>(db: Database, command: CatalogMutation, local: () => Promise<T>): Promise<T> {
    const binding = this.session.dataBinding();
    const owner = this.session.current();
    if (!binding || !owner) throw Error('Catalog account required.');
    const current = () => (this.session.dataBinding() === binding ? owner : null);
    if (!db.hasActiveTransaction) {
      const result = await accountData<T, CatalogMutation>(
        current,
        command,
        this.port,
        'catalog',
        this.session.nativeGeneration(),
      );
      if (!current()) throw Error('Catalog account changed.');
      if (result.native) return result.value;
    }
    const value = await local();
    if (!current()) throw Error('Catalog account changed.');
    return value;
  }
}
