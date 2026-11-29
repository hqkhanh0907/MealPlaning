import type { AccountReply } from '../../../core/account/account-auth-port';
import type { UserProfile } from '../../../core/models/user-profile.model';
import type { FitnessHistoryModule } from './history-standalone/types';
import type { FitnessLibraryModule } from './library-standalone/types';
import type { PlansModule } from './plans-standalone/types';
import type { FitnessLease } from './standalone/data';
import { openFitnessPanel } from './standalone/panel';
import type { FitnessModule } from './standalone/types';
import { joinTrainingPanels, type TrainingPanel } from './training-navigation';

export type { TrainingPanel } from './training-navigation';
export type TrainingModule = FitnessModule &
  FitnessHistoryModule &
  FitnessLibraryModule &
  PlansModule;

export function openTrainingPanel(
  wasm: TrainingModule,
  lease: FitnessLease,
  profile: UserProfile,
  identity: () => Promise<AccountReply>,
  navigate: (path: string) => Promise<boolean>,
  changed: () => void,
  reset: () => void,
  refreshWorkoutReminders: () => Promise<void>,
): TrainingPanel {
  const workout = openFitnessPanel(
    wasm,
    lease,
    profile,
    identity,
    navigate,
    changed,
    reset,
    refreshWorkoutReminders,
  );
  return joinTrainingPanels(
    workout,
    async () => {
      const { openFitnessHistoryPanel } = await import('./history-standalone/panel');
      if (!lease.isCurrent()) throw Error('Workout account changed.');
      return openFitnessHistoryPanel(wasm, lease, identity, navigate, changed, reset);
    },
    async () => {
      const { openFitnessLibraryPanel } = await import('./library-standalone/panel');
      if (!lease.isCurrent()) throw Error('Workout account changed.');
      return openFitnessLibraryPanel(
        wasm,
        lease,
        identity,
        navigate,
        changed,
        reset,
        refreshWorkoutReminders,
      );
    },
    async () => {
      const { openFitnessPlansPanel } = await import('./plans-standalone/panel');
      if (!lease.isCurrent()) throw Error('Workout account changed.');
      return openFitnessPlansPanel(
        wasm,
        lease,
        identity,
        navigate,
        changed,
        reset,
        refreshWorkoutReminders,
      );
    },
  );
}
