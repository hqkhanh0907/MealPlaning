import { inject, Injectable, InjectionToken } from '@angular/core';
import { registerPlugin } from '@capacitor/core';
import { AccountSession, type AccountIdentity } from './account-session';
import { accountData, type DataPort, type DataResult } from './bound-data';
import type { WorkoutSetInput } from '../models/fitness-workout-set';
import type { TrainingPlanExerciseDraft } from '../models/fitness.types';
import type { WorkoutMovementSource, WorkoutVenuePreview } from '../models/workout-coaching';

export type WorkoutStart =
  | { op: 'startFreeSession' }
  | { op: 'startGuidedSession'; dayId: string }
  | { op: 'startComposedSession'; exercises: readonly (TrainingPlanExerciseDraft | string)[] }
  | { op: 'replaySession'; sourceId: string };
export type WorkoutBinding = () => AccountIdentity | null;

type Measurements = Pick<WorkoutSetInput, 'weightKg' | 'reps'> & {
  durationSeconds?: number | null | 'invalid';
};
export type WorkoutCommand =
  | (WorkoutStart & {
      date: string;
      now: string | null;
      placeId: string | null;
      preview?: WorkoutVenuePreview;
    })
  | { op: 'previewMovements'; sources: readonly WorkoutMovementSource[]; placeId: string | null }
  | { op: 'getActiveSession' }
  | { op: 'getSession'; sessionId: string }
  | { op: 'getWorkoutExercise'; id: string }
  | { op: 'recordCompletionNote'; id: string; note: string }
  | { op: 'confirmNextLoad'; id: string; kg: number | null | 'invalid' }
  | { op: 'completionSummary'; id: string }
  | { op: 'replaceMovement'; id: string; replacement: string; atPlace: boolean }
  | { op: 'addExerciseToSession'; sessionId: string; exerciseId: string; sortOrder?: number }
  | { op: 'completeSession'; sessionId: string; now: string | null }
  | {
      op: 'addSet';
      exerciseId: string;
      setId: string;
      input: Measurements & Omit<WorkoutSetInput, 'weightKg' | 'reps' | 'durationSeconds'>;
      now: string;
    }
  | { op: 'skipSet'; exerciseId: string; setId: string; weightKg: number; reps: number }
  | {
      op: 'reviseCompletedSet';
      sessionId: string;
      setId: string;
      input: Measurements;
      now: string;
    };

const native = registerPlugin<DataPort<WorkoutCommand>>('MealPlanWorkout');
export const WORKOUT_PORT = new InjectionToken<DataPort<WorkoutCommand>>('MealPlanWorkout', {
  providedIn: 'root',
  factory: () => ({ binding: (o) => native.binding(o), apply: (o) => native.apply(o) }),
});

export function workoutWireInput<
  T extends Pick<WorkoutSetInput, 'weightKg' | 'reps' | 'durationSeconds'>,
>(input: T): Omit<T, 'durationSeconds'> & Measurements {
  const duration = input.durationSeconds;
  // JSON serializes non-finite numbers as null, which is a valid absent duration for repetitions.
  return {
    ...input,
    durationSeconds: duration != null && !Number.isFinite(duration) ? 'invalid' : duration,
  };
}

@Injectable({ providedIn: 'root' })
export class WorkoutData {
  private readonly port = inject(WORKOUT_PORT);
  private readonly account = inject(AccountSession);
  readonly current = this.account.current;
  captureBinding(): WorkoutBinding {
    const owner = this.current(),
      binding = this.account.dataBinding();
    return () =>
      this.account.dataBinding() === binding && this.current()?.id === owner?.id ? owner : null;
  }
  assertOwner(
    expected: AccountIdentity | null | undefined,
    current: WorkoutBinding = this.current,
  ): void {
    if (!expected) throw Error('Workout account required.');
    if (current() !== expected) throw Error('Workout account changed.');
  }
  run<T>(command: WorkoutCommand, current: WorkoutBinding = this.current): Promise<DataResult<T>> {
    return accountData<T, WorkoutCommand>(
      current,
      command,
      this.port,
      'workout',
      this.account.nativeGeneration(),
      command.op === 'recordCompletionNote' || command.op === 'confirmNextLoad'
        ? 'empty-receipt'
        : 'binding',
    );
  }
}
