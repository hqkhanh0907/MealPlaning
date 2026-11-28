import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { firstValueFrom } from 'rxjs';
import { JsonCatalogSeed } from './json-catalog-seed';
export { SEED_VERSION } from './json-catalog-seed';
import { Database } from '../database/database';
import { SeedData, type FoodSeedCounts } from '../../account/seed-data';
import type { SeedDishRecord, SeedIngredientRecord } from './seed-records';
export type { SeedDishIngredient, SeedDishRecord, SeedIngredientRecord } from './seed-records';

const INGREDIENTS_URL = 'assets/seed/ingredients.json';
const COMPOSITES_URL = 'assets/seed/composites.json';
const DISHES_URL = 'assets/seed/dishes.json';

@Injectable({ providedIn: 'root' })
export class SeedLoader {
  private readonly db = inject(Database);
  private readonly http = inject(HttpClient);
  private readonly native = Capacitor.getPlatform() === 'android' ? inject(SeedData) : null;
  private readonly startupBinding = this.native?.binding() ?? null;
  readonly dataRevision = signal(0);

  async run(options: { retryUnconfirmed?: boolean } = {}): Promise<FoodSeedCounts> {
    if (this.native) {
      let unconfirmed = false;
      const result = await this.native
        .run(this.startupBinding, () => {
          unconfirmed = true;
        })
        .catch((error) => {
          if (!options.retryUnconfirmed || !unconfirmed) throw error;
          return this.native!.run(this.startupBinding);
        });
      if (result.native) return this.publish(result.value, result.recoverRevision);
    }
    const [ingredients, composites, dishes] = await Promise.all([
      firstValueFrom(this.http.get<SeedIngredientRecord[]>(INGREDIENTS_URL)),
      firstValueFrom(this.http.get<SeedIngredientRecord[]>(COMPOSITES_URL)),
      firstValueFrom(this.http.get<SeedDishRecord[]>(DISHES_URL)),
    ]);

    return this.publish(
      await new JsonCatalogSeed(this.db).run(ingredients, composites, dishes, () =>
        this.native?.assertBinding(this.startupBinding),
      ),
    );
  }

  private publish(counts: FoodSeedCounts, recoverRevision = false): FoodSeedCounts {
    this.native?.assertBinding(this.startupBinding);
    if (recoverRevision || counts.ingredients > 0 || counts.dishes > 0)
      this.dataRevision.update((value) => value + 1);
    return counts;
  }
}
