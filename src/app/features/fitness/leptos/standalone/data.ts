import { nativeWorkoutPort } from '../../../../core/account/native-workout-port';
import { accountData, type DataPort } from '../../../../core/account/bound-data';
import type { WorkoutCommand } from '../../../../core/account/workout-data';
import type {
  AiTrainingPlanDraft,
  PersonalTrainingPlanDraft,
} from '../../../../core/models/fitness.types';
export interface FitnessLease {
  ownerId: string;
  generation: string;
  isCurrent(): boolean;
}
export type FitnessCommand =
  | WorkoutCommand
  | { op: 'fitnessPlaces' }
  | { op: 'fitnessHistoryList' }
  | { op: 'fitnessLibraryExercises' }
  | { op: 'fitnessPlans' | 'fitnessFinderSchedule' }
  | { op: 'fitnessPlanDays'; id: string }
  | { op: 'saveFitnessFinderSchedule'; weekdays: number[]; minutes: number }
  | { op: 'setFitnessDefaultPlace'; id: string }
  | { op: 'fitnessPlanReceipt'; requestId: string }
  | { op: 'activateFitnessPlan'; id: string; expectedActiveId?: string | null }
  | { op: 'fitnessPlanSummary'; id: string }
  | {
      op: 'saveFitnessPlan';
      sourceId: string;
      draft: PersonalTrainingPlanDraft;
      expectedActiveId?: string | null;
      requestId?: string;
    }
  | {
      op: 'createFitnessAiPlan';
      draft: AiTrainingPlanDraft;
      expectedActiveId?: string | null;
      requestId?: string;
    }
  | { op: 'fitnessHistoryTrend'; today: string }
  | { op: 'deleteHistorySession'; id: string }
  | { op: 'fitnessDefaultPlace' }
  | { op: 'fitnessLastSets'; placeId: string | null }
  | {
      op: 'saveFitnessPlace';
      place: { id: string; name: string; equipment: readonly string[] | null };
    }
  | {
      op: 'deleteSet' | 'removeExerciseFromSession' | 'undoCancel' | 'workoutSessionStatus';
      id: string;
    }
  | { op: 'cancelSession'; id: string; now: string | null }
  | { op: 'fitnessHome'; date: string }
  | { op: 'seedFitnessExercises' | 'seedFitnessPlans' };
const plugin: DataPort<FitnessCommand> = nativeWorkoutPort;
export function openFitnessData(
  lease: FitnessLease,
  port: DataPort<FitnessCommand> = plugin,
  onLost?: () => void,
): { command(c: FitnessCommand): Promise<unknown>; seed(): Promise<void> } {
  const owner = { id: lease.ownerId };
  const current = (): { id: string } | null => (lease.isCurrent() ? owner : null);
  let seeded: Promise<void> | null = null;
  let notified = false;
  const lost = (): void => {
    if (!notified) {
      notified = true;
      onLost?.();
    }
  };
  async function command(c: FitnessCommand): Promise<unknown> {
    if (!current()) {
      lost();
      throw Error('Workout account changed.');
    }
    const empty = [
      'seedFitnessExercises',
      'seedFitnessPlans',
      'recordCompletionNote',
      'confirmNextLoad',
      'deleteSet',
      'deleteHistorySession',
      'saveFitnessFinderSchedule',
      'setFitnessDefaultPlace',
      'activateFitnessPlan',
      'removeExerciseFromSession',
      'undoCancel',
      'saveFitnessPlace',
      'cancelSession',
    ].includes(c.op);
    const result = await accountData(
      current,
      c,
      port,
      'workout',
      lease.generation,
      empty ? 'empty-receipt' : 'binding',
    ).catch((e: unknown) => {
      const code = e && typeof e === 'object' && 'code' in e ? e.code : null;
      if (
        !current() ||
        (typeof code === 'string' && code.startsWith('workout_session_')) ||
        (e instanceof Error && /^Workout account (required|changed)\.$/.test(e.message))
      )
        lost();
      throw e;
    });
    if (!current()) {
      lost();
      throw Error('Workout account changed.');
    }
    if (!result.native) throw Error('Native workout storage unavailable.');
    return result.value;
  }
  return {
    command,
    seed: () =>
      (seeded ??= command({ op: 'seedFitnessExercises' })
        .then(() => command({ op: 'seedFitnessPlans' }))
        .then(() => undefined)
        .catch((error) => {
          seeded = null;
          throw error;
        })),
  };
}
