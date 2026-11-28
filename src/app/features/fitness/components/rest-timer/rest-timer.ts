import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { IonButton, IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { refreshOutline, timerOutline } from 'ionicons/icons';
import { fitnessSessionRuntime } from '../../../../core/stores/fitness-session-runtime';

@Component({
  selector: 'app-rest-timer',
  standalone: true,
  imports: [IonButton, IonIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './rest-timer.html',
  styleUrl: './rest-timer.scss',
  host: { '(document:visibilitychange)': 'updateRemaining()' },
})
export class RestTimer {
  private readonly destroyRef = inject(DestroyRef);
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private endsAt = 0;
  private readonly clock = fitnessSessionRuntime()?.createWorkoutRestClock() ?? null;

  readonly seconds = input(0);
  readonly restartKey = input<string | null>(null);
  readonly remaining = signal(0);
  readonly isRunning = signal(false);

  readonly label = computed(() => {
    const value = this.remaining();
    const minutes = Math.floor(value / 60);
    const seconds = String(value % 60).padStart(2, '0');
    return `${minutes}:${seconds}`;
  });

  constructor() {
    addIcons({ refreshOutline, timerOutline });
    effect(() => {
      const next = this.seconds();
      // A new logged set can request the same duration.
      this.restartKey();
      untracked(() => {
        this.reset(next);
        if (next > 0) {
          this.start();
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      this.clearInterval();
      this.clock?.free();
    });
  }

  start(): void {
    if (this.remaining() <= 0 || this.isRunning()) return;
    this.isRunning.set(true);
    this.clearInterval();
    if (this.clock) this.clock.start(Date.now());
    else this.endsAt = Date.now() + this.remaining() * 1000;
    this.intervalId = setInterval(() => this.updateRemaining(), 1000);
  }

  protected updateRemaining(): void {
    if (!this.isRunning()) return;
    if (this.clock) {
      this.clock.tick(Date.now());
      this.remaining.set(this.clock.remaining);
      if (!this.clock.running) {
        this.isRunning.set(false);
        this.clearInterval();
      }
      return;
    }
    const secondsLeft = Math.max(0, Math.ceil((this.endsAt - Date.now()) / 1000));
    this.remaining.set(Math.min(this.remaining(), secondsLeft));
    if (secondsLeft === 0) {
      this.isRunning.set(false);
      this.clearInterval();
    }
  }

  reset(seconds = this.seconds()): void {
    this.clearInterval();
    this.isRunning.set(false);
    if (this.clock) {
      this.clock.reset(seconds);
      this.remaining.set(this.clock.remaining);
    } else this.remaining.set(Math.max(0, Math.round(seconds)));
  }

  private clearInterval(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
