import { Capacitor } from '@capacitor/core';
import { loadedLeptosModule } from '../leptos-module';
import type { WorkoutExerciseDetail, WorkoutSet, WorkoutSetDraft } from '../models/fitness.types';
import type { WorkoutSetInput } from '../models/fitness-workout-set';
import type { LastWorkoutSet } from '../models/workout-coaching';

interface WorkoutRestClock {
  readonly remaining: number;
  readonly running: boolean;
  reset(seconds: number): void;
  start(now: number): boolean;
  tick(now: number): void;
  free(): void;
}
interface SessionRuntime {
  recoverWorkoutDraft(
    ex: WorkoutExerciseDetail,
    prior: LastWorkoutSet | undefined,
    slot: string,
    raw: string | null,
  ): { slot: string; draft: WorkoutSetDraft };
  encodeWorkoutDraft(draft: WorkoutSetDraft, slot: string, exercise: string): string;
  workoutDraftKey(owner: string | undefined, id: string): string;
  chooseWorkoutCursor(
    exercises: WorkoutExerciseDetail[],
    preferred: string | null,
    stored: () => string | null,
  ): string | undefined;
  lastUsableWorkoutSet(sets: WorkoutSet[]): WorkoutSet | undefined;
  prepareWorkoutLog(
    id: string,
    draft: WorkoutSetDraft,
  ): { ok: true; value: WorkoutSetInput } | { ok: false; message: string };
  prepareWorkoutSkip(id: string, draft: WorkoutSetDraft): { weightKg: number; reps: number };
  repeatWorkoutDraft(id: string, set: WorkoutSet): WorkoutSetDraft;
  createWorkoutRestClock(): WorkoutRestClock;
}
export function fitnessSessionRuntime(): SessionRuntime | null {
  const module = Capacitor.getPlatform() === 'android' ? loadedLeptosModule() : undefined;
  return module &&
    'recoverWorkoutDraft' in module &&
    typeof module.recoverWorkoutDraft === 'function' &&
    'createWorkoutRestClock' in module
    ? (module as unknown as SessionRuntime)
    : null;
}
