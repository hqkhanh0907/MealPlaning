import { NativeDatabase } from './native-database';

let active:
  | { name: string; owner: string; generation: string; database: NativeDatabase }
  | undefined;
export function documentAccountDatabase(
  name: string,
  owner?: string,
  generation?: string,
): NativeDatabase {
  if (!owner || !generation) {
    active = undefined;
    return new NativeDatabase(name, owner, generation);
  }
  if (active?.name === name && active.owner === owner && active.generation === generation)
    return active.database;
  const database = new NativeDatabase(name, owner, generation, true);
  active = { name, owner, generation, database };
  return database;
}
