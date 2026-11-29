import type { FitnessModule } from '../standalone/types';

export interface LibrarySnapshot {
  results: object;
}
export interface LibraryRegion {
  update(json: string): void;
  free(): void;
}
type Action = (event: { type: string; value: string }) => void;
export interface FitnessLibraryModule extends FitnessModule {
  openStandaloneFitnessLibrary(
    owner: string,
    generation: string,
    effects: (op: string, value?: unknown) => unknown,
  ): {
    enter(): Promise<void>;
    refresh(): Promise<void>;
    action(op: string, value: string): Promise<void>;
    snapshot(): string;
    back(): boolean;
    overlay(): boolean;
    detach(): void;
    free(): void;
  };
  mountFitnessLibraryFrame(
    host: HTMLElement,
    json: string,
    action: Action,
    selection?: boolean,
  ): LibraryRegion;
  mountFitnessLibraryGuide(host: HTMLElement, json: string, action: Action): LibraryRegion;
  mountFitness(host: HTMLElement, region: 'exercises', json: string, action: Action): LibraryRegion;
}
