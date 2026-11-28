import type { Exercise } from '../../../../core/models/fitness.types';
import { catalogEntry, catalogReviewedFacts } from '../../../../core/models/exercise-catalog';
import {
  discoveryMuscleLabels,
  equipmentFilterChoices,
  exerciseEquipmentLabel,
  indexExercise,
  inventoryChoices,
} from '../../../../core/models/exercise-discovery';
import { normalize } from '../../../../core/utils/fuzzy-match';
import type { FitnessModule } from './types';
interface Filter {
  query: string;
  muscle: string | null;
  gear: string | null;
  place: string | null;
  name: string | null;
  available: string[] | null;
}
interface FitnessCatalog {
  load(rows: Exercise[]): {
    muscles: [string, string][];
    gear: typeof equipmentFilterChoices;
    inventory: typeof inventoryChoices;
  };
  query(filter: Filter): {
    total: number;
    embedded: boolean;
    query: string;
    filtered: boolean;
    place: string | null;
    known: boolean;
    group: string | null;
    rows: { id: string; name: string; match: string | null; equipment: string[] | null }[];
  };
  inventory(term: string): typeof inventoryChoices;
  facts(rows: Exercise[]): (ReturnType<typeof catalogReviewedFacts> & {
    id: string;
    name: string;
    equipmentLabel: string;
  })[];
  free(): void;
}
export function fitnessCatalog(wasm: FitnessModule): FitnessCatalog {
  let entries: ReturnType<typeof indexExercise>[] = [];
  let index: ReturnType<FitnessModule['createFitnessIndex']> | undefined;
  return {
    load(rows: Exercise[]) {
      entries = rows.map(indexExercise);
      index?.free();
      index = wasm.createFitnessIndex(
        JSON.stringify(
          entries.map(({ exercise, primary, secondary, required, equipment, searchTerms }) => ({
            id: exercise.id,
            primary,
            secondary,
            required,
            equipment,
            searchTerms,
          })),
        ),
      );
      return {
        muscles: Object.entries(discoveryMuscleLabels),
        gear: equipmentFilterChoices,
        inventory: inventoryChoices,
      };
    },
    query(filter: Filter) {
      if (!index) throw Error('Workout index unavailable.');
      const positions = JSON.parse(
        index.query(
          JSON.stringify({
            query: normalize(filter.query),
            muscle: filter.muscle,
            gear: filter.gear,
            available: filter.available,
          }),
        ),
      ) as [number, string | null][];
      return {
        total: positions.length,
        embedded: false,
        query: filter.query,
        filtered: !!(filter.muscle || filter.gear || filter.place),
        place: filter.name,
        known: filter.available !== null,
        group: filter.muscle
          ? (Object.entries(discoveryMuscleLabels).find(([k]) => k === filter.muscle)?.[1] ?? null)
          : null,
        rows: positions.map(([i, match]) => {
          const e = entries[i];
          return {
            id: e.exercise.id,
            name: e.exercise.name_vi || e.exercise.name,
            match,
            equipment: e.required?.map(exerciseEquipmentLabel) ?? null,
          };
        }),
      };
    },
    inventory(term: string) {
      return inventoryChoices.filter(([, label]) => normalize(label).includes(normalize(term)));
    },
    facts(rows: Exercise[]) {
      return rows.flatMap((ex) => {
        const entry = catalogEntry(ex.id);
        if (!entry) return [];
        const facts = catalogReviewedFacts(entry);
        return [
          {
            id: ex.id,
            name: ex.name_vi || ex.name,
            ...facts,
            equipmentLabel:
              facts.required?.map(exerciseEquipmentLabel).join(', ') || 'Không cần dụng cụ',
          },
        ];
      });
    },
    free() {
      index?.free();
      index = undefined;
      entries = [];
    },
  };
}
