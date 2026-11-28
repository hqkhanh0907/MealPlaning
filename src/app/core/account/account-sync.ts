import {
  DestroyRef,
  Injectable,
  InjectionToken,
  computed,
  effect,
  inject,
  linkedSignal,
} from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { nativeAccount, type NativeSyncState, type SyncStatus } from './native-account';
import { prepareWorkspace } from './workspace-snapshot';
import { type WorkoutConflictChoices, type WorkoutSyncConflict } from './workout-sync-conflict';
import { openSyncController, type SyncTransport } from './sync-controller';

export const SYNC_TRANSPORT = new InjectionToken<SyncTransport>('Account sync transport', {
  providedIn: 'root',
  factory: () => nativeAccount,
});

@Injectable({ providedIn: 'root' })
export class AccountSync {
  private readonly db = inject(Database);
  private readonly session = inject(AccountSession);
  private readonly transport = inject(SYNC_TRANSPORT);
  private readonly scope = computed(() =>
    Capacitor.getPlatform() === 'android' ? this.session.dataBinding() : null,
  );
  readonly status = linkedSignal<string | null, SyncStatus>({
    source: this.scope,
    computation: () => 'idle',
  });
  readonly lastSync = linkedSignal<string | null, string | null>({
    source: this.scope,
    computation: () => null,
  });
  readonly reason = linkedSignal({ source: this.scope, computation: () => '' });
  readonly workoutConflict = linkedSignal<string | null, WorkoutSyncConflict | null>({
    source: this.scope,
    computation: () => null,
  });
  private ready = false;
  private stateOwner: string | null = null;
  private remoteRevision = 0;
  private running: Promise<void> | null = null;
  private readonly controller =
    Capacitor.getPlatform() === 'android'
      ? openSyncController(
          {
            binding: () => {
              const ownerId = this.session.current()?.id,
                key = this.session.dataBinding();
              return ownerId && key
                ? { ownerId, key, generation: this.session.nativeGeneration() }
                : null;
            },
            required: () => this.session.required,
            schemaReady: () => this.db.workspaceSchemaReady,
            prepare: () => prepareWorkspace(this.db),
            online: () => navigator.onLine,
            publish: (view) => {
              this.status.set(view.status);
              this.lastSync.set(view.lastSync);
              this.reason.set(view.reason);
              this.workoutConflict.set(view.workoutConflict);
            },
            reload: () => window.location.reload(),
          },
          this.transport,
        )
      : undefined;

  constructor() {
    const controller = this.controller;
    if (controller) {
      effect(() => controller.bind());
      inject(DestroyRef).onDestroy(() => controller.free());
    } else effect(() => this.resetForOwner(this.session.current()?.id ?? null));
  }

  async initialize(restoreWorkspace: boolean): Promise<void> {
    if (this.controller) return this.controller.initialize(restoreWorkspace);
    const owner = this.session.current()?.id;
    if (!this.session.required || !owner) return;
    this.resetForOwner(owner);
    if (!this.db.workspaceSchemaReady) await prepareWorkspace(this.db);
    if (this.session.current()?.id !== owner) return;
    this.ready = true;
    await this.refreshStatus(false);
    if (restoreWorkspace && navigator.onLine) await this.sync(true);
  }

  async refreshStatus(reload = true): Promise<void> {
    if (this.controller) return this.controller.refreshStatus(reload);
    const owner = this.session.current()?.id;
    this.resetForOwner(owner ?? null);
    if (!this.ready || !owner || this.running) return;
    try {
      this.applyState(await this.transport.status(), owner, reload);
    } catch {
      if (this.session.current()?.id === owner) this.status.set('offline');
    }
  }

  sync(restore = false): Promise<void> {
    if (this.controller) return this.controller.transfer('sync', null, !restore);
    return this.run((ownerId) => this.transport.syncNow({ ownerId }), !restore);
  }

  resolveConflict(useServer: boolean): Promise<void> {
    if (this.controller) return this.controller.transfer('resolve', useServer, true);
    return this.run((ownerId) => this.transport.resolveConflict({ ownerId, useServer }), true);
  }

  resolveWorkoutConflict(choices: WorkoutConflictChoices): Promise<void> {
    if (this.controller) return this.controller.transfer('workout', choices, true);
    const conflict = this.workoutConflict();
    if (!conflict) return Promise.resolve();
    const { operationId, revision } = conflict;
    return this.run(
      (ownerId) =>
        this.transport.resolveWorkoutConflict({
          ownerId,
          resolution: { operationId, revision, choices },
        }),
      true,
    );
  }

  private run(
    action: (ownerId: string) => Promise<NativeSyncState>,
    reload: boolean,
  ): Promise<void> {
    const owner = this.session.current()?.id;
    this.resetForOwner(owner ?? null);
    if (!this.ready || !owner) return Promise.resolve();
    if (this.running) return this.running;
    this.status.set('working');
    const current = action(owner)
      .then((state) => this.applyState(state, owner, reload))
      .catch(() => {
        if (this.session.current()?.id === owner) this.status.set('offline');
      })
      .finally(() => {
        if (this.running === current) this.running = null;
      });
    this.running = current;
    return current;
  }

  private applyState(state: NativeSyncState, owner: string, reload: boolean): void {
    if (this.session.current()?.id !== owner) return;
    const revision = Math.max(this.remoteRevision, state.remoteRevision ?? 0);
    const changed = revision > this.remoteRevision;
    this.remoteRevision = revision;
    this.status.set(state.status);
    this.lastSync.set(state.lastSync ?? null);
    this.reason.set(state.reason ?? '');
    this.workoutConflict.set(state.workoutConflict ?? null);
    if (reload && changed) window.location.reload();
  }

  private resetForOwner(owner: string | null): void {
    if (this.stateOwner === owner) return;
    this.stateOwner = owner;
    this.ready = false;
    this.remoteRevision = 0;
    this.running = null;
    this.status.set('idle');
    this.lastSync.set(null);
    this.reason.set('');
    this.workoutConflict.set(null);
  }
}
