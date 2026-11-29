import type { TrainingAiModule } from './ai';
import type { FitnessLibraryModule, LibraryRegion } from '../library-standalone/types';
export interface StandaloneFitnessPlans {
  attach(host: HTMLElement): void;
  detach(): void;
  enter(today: string): Promise<void>;
  refresh(today: string): Promise<void>;
  action(name: string, id?: string, value?: string): Promise<void>;
  snapshot(): string;
  overlay(): boolean;
  back(): boolean;
  free(): void;
}
export interface PlansModule extends TrainingAiModule, FitnessLibraryModule {
  mountTrainingPlanEditor(
    host: HTMLElement,
    json: string,
    action: (event: { type: string; value: string }) => void,
  ): LibraryRegion;
  openStandaloneFitnessPlans(
    owner: string,
    generation: string,
    effects: (name: string, arg?: unknown) => unknown,
  ): StandaloneFitnessPlans;
}
