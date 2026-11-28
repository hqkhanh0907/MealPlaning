export interface StandaloneFitnessHistory {
  attach(root: HTMLElement): void;
  detach(): void;
  suspend(): void;
  enter(today: string): Promise<void>;
  refresh(today: string): Promise<void>;
  action(kind: string, sessionId?: string, value?: string): Promise<void>;
  snapshot(): string;
  overlay(): boolean;
  back(): boolean;
  free(): void;
}
export interface FitnessHistoryModule {
  openStandaloneFitnessHistory(
    owner: string,
    generation: string,
    effects: (name: string, data?: unknown) => unknown,
  ): StandaloneFitnessHistory;
}
