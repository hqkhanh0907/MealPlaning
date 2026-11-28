import type { AccountIdentity } from '../account/account-session';
import { accountData, type DataPort } from '../account/bound-data';
import type { FoodSeedCommand } from '../account/seed-data';
import type { Database } from '../services/database/database';
import type { SeedDishRecord, SeedIngredientRecord } from '../services/seed/seed-records';

type SeedDatabase = Pick<Database, 'getOne' | 'execute' | 'withTransaction' | 'query'>;

export async function seedFromLocalAssets(
  db: SeedDatabase,
  check: () => Promise<void>,
  read: (name: string) => Promise<unknown> = readPackagedAsset,
): Promise<void> {
  const [{ JsonCatalogSeed }, ingredients, composites, dishes] = await Promise.all([
    import('../services/seed/json-catalog-seed'),
    read('ingredients'),
    read('composites'),
    read('dishes'),
  ]);
  await check();
  await new JsonCatalogSeed(db).run(
    ingredients as SeedIngredientRecord[],
    composites as SeedIngredientRecord[],
    dishes as SeedDishRecord[],
    check,
  );
}

async function readPackagedAsset(name: string): Promise<unknown> {
  const response = await fetch(new URL('assets/seed/' + name + '.json', document.baseURI), {
    mode: 'same-origin',
  });
  if (!response.ok) throw Error('Could not read food catalog ' + name);
  return response.json();
}

export async function seedOnDevice(
  identity: AccountIdentity,
  generation: string,
  port: DataPort<FoodSeedCommand>,
  check: () => Promise<void>,
  fallback: () => Promise<void>,
): Promise<void> {
  const result = await accountData<unknown, FoodSeedCommand>(
    () => identity,
    { op: 'seedFoodCatalog' },
    port,
    'seed',
    generation,
  );
  await check();
  if (!result.native) {
    await fallback();
    return;
  }
  const v = result.value;
  if (
    !v ||
    typeof v !== 'object' ||
    !('ingredients' in v) ||
    !('dishes' in v) ||
    ![v.ingredients, v.dishes].every(
      (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0,
    )
  )
    throw Error('Invalid native seed counts.');
}
