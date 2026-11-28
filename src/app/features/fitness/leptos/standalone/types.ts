export type FitnessRoute = '/training/today' | '/training/session';
export interface StandaloneFitness {
  attach(root: HTMLElement): void;
  detach(): void;
  suspend(): void;
  enter(route: FitnessRoute, date: string): Promise<void>;
  refresh(date: string): Promise<void>;
  action(type: string, value?: string): Promise<void>;
  snapshot(): string;
  timer(now: number): void;
  back(): boolean;
  overlay(): boolean;
  free(): void;
}
export interface FitnessModule {
  createFitnessIndex(json: string): { query(json: string): string; free(): void };
  openStandaloneFitness(
    owner: string,
    generation: string,
    effects: (name: string, data?: unknown) => unknown,
  ): StandaloneFitness;
}
