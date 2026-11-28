import { loadedLeptosModule, type LeptosModule } from '../leptos-module';
import { nativeAccount, type NativeSyncState, type SyncStatus } from './native-account';
import type {
  WorkoutConflictChoices,
  WorkoutConflictResolution,
  WorkoutSyncConflict,
} from './workout-sync-conflict';

interface SyncBinding {
  ownerId: string;
  key: string;
  generation?: string;
}
export interface SyncView {
  status: SyncStatus;
  reason: string;
  lastSync: string | null;
  workoutConflict: WorkoutSyncConflict | null;
}
export interface SyncController {
  bind(): void;
  initialize(restore: boolean): Promise<void>;
  refreshStatus(reload: boolean): Promise<void>;
  transfer(kind: 'sync', value: null, reload: boolean): Promise<void>;
  transfer(kind: 'resolve', value: boolean, reload: boolean): Promise<void>;
  transfer(kind: 'workout', value: WorkoutConflictChoices, reload: boolean): Promise<void>;
  free(): void;
}
interface NativeRequest {
  ownerId: string;
  generation?: string;
}
export interface SyncTransport {
  status(options?: NativeRequest): Promise<NativeSyncState>;
  syncNow(options: NativeRequest): Promise<NativeSyncState>;
  resolveConflict(options: NativeRequest & { useServer: boolean }): Promise<NativeSyncState>;
  resolveWorkoutConflict(
    options: NativeRequest & { resolution: WorkoutConflictResolution },
  ): Promise<NativeSyncState>;
}
interface Ports {
  binding(): SyncBinding | null;
  required(): boolean;
  schemaReady(): boolean;
  prepare(): Promise<void>;
  online(): boolean;
  publish(view: SyncView): void;
  reload(): void;
}
interface SyncModule extends LeptosModule {
  openAccountSync?(port: (name: string, payload?: unknown) => unknown): SyncController;
}
export function openSyncController(
  ports: Ports,
  transport: SyncTransport = nativeAccount,
  module: SyncModule | undefined = loadedLeptosModule(),
): SyncController | undefined {
  return module?.openAccountSync?.((op, v) => {
    switch (op) {
      case 'binding':
        return ports.binding();
      case 'required':
        return ports.required();
      case 'schemaReady':
        return ports.schemaReady();
      case 'prepare':
        return ports.prepare();
      case 'online':
        return ports.online();
      case 'publish':
        return ports.publish(v as SyncView);
      case 'reload':
        return ports.reload();
      case 'status':
        return transport.status(v as NativeRequest);
      case 'sync':
        return transport.syncNow(v as NativeRequest);
      case 'resolve':
        return transport.resolveConflict(v as NativeRequest & { useServer: boolean });
      case 'workout':
        return transport.resolveWorkoutConflict(
          v as NativeRequest & { resolution: WorkoutConflictResolution },
        );
      default:
        throw Error('Unknown account sync operation.');
    }
  });
}
