import type { UserProfile } from '../models/user-profile.model';
import { loadLeptosModule } from '../leptos-module';
import { localIsoDate } from '../utils/local-date';
import {
  acquireSignedInDocument,
  type SignedInDocument,
  type SignedInHost,
  type SignedInPolicy,
} from './document-runtime';
import { nativeSignedInPlatform, type NativeSignedInPlatform } from './native-platform';

export interface SignedInActor {
  ownerId: string;
  generation: string;
  profile: UserProfile;
  preparedByOnboarding: boolean;
}
export interface SignedInCallbacks {
  day(iso: string): void;
  profile(row: UserProfile): void;
  online(value: boolean): void;
  restored(): void;
  changed(): void;
  reset(): void;
}
export interface NativeSignedInRuntime {
  start(): void;
  refreshReminders(permissionGranted?: true): Promise<void>;
  profileSaved(profile: UserProfile): void;
  dispose(): void;
  handoff(): void;
}

export async function openSignedInRuntime(
  input: SignedInActor,
  callbacks: SignedInCallbacks,
  platform: NativeSignedInPlatform = nativeSignedInPlatform,
): Promise<NativeSignedInRuntime> {
  const module = await loadLeptosModule();
  if (!('createSignedInRuntime' in module) || typeof module.createSignedInRuntime !== 'function')
    throw Error('Missing signed-in Android policy.');
  const binding = JSON.stringify([input.ownerId, input.generation]);
  let active = true,
    detached = false,
    started = false,
    pendingRestore = false;
  let row = input.profile,
    published: UserProfile | null = null,
    revision = 0,
    refreshing: Promise<void> | null = null,
    profileTail = Promise.resolve(),
    reminderTail = Promise.resolve();
  let reminderVersion = 0;
  let documentHandle: SignedInDocument | undefined;
  let photo: { remove(): Promise<void> } | undefined;
  const close = (): void => {
    active = false;
    reminderVersion++;
    if (photo) {
      void photo.remove().catch(() => undefined);
      photo = undefined;
    }
    documentHandle?.dispose();
  };
  const reset = (): void => {
    if (!active) return;
    close();
    if (!detached) callbacks.reset();
  };
  const check = async (): Promise<void> => {
    if (!active) throw Error('Signed-in runtime closed.');
    let bound: Awaited<ReturnType<NativeSignedInPlatform['authority']>>;
    try {
      bound = await platform.authority(input.ownerId);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (
        code === 'profile_session_revoked' ||
        code === 'profile_session_changed' ||
        code === 'account_changed'
      )
        reset();
      else if (code === 'profile_session_required') {
        const actual = await platform.identity();
        if (
          'identity' in actual &&
          (!('generation' in actual) ||
            actual.identity.id !== input.ownerId ||
            actual.generation !== input.generation)
        )
          reset();
      }
      throw error;
    }
    if (!active) throw Error('Signed-in runtime closed.');
    if (
      bound.ownerId !== input.ownerId ||
      bound.generation !== input.generation ||
      typeof bound.reason !== 'string' ||
      bound.reason === 'session_revoked'
    ) {
      reset();
      throw Error('Signed-in account changed.');
    }
  };
  const publish = (): boolean => active && !detached;
  const task = (name: string, work: () => Promise<void>): void => {
    void work().catch(() => {
      if (publish()) console.warn('[Signed-in runtime] ' + name + ' failed.');
    });
  };
  const profileSaved = (next: UserProfile): void => {
    if (!publish()) return;
    row = next;
    const last = published;
    if (
      !last ||
      (Object.keys(next) as (keyof UserProfile)[]).some((key) => next[key] !== last[key])
    ) {
      published = next;
      callbacks.profile(next);
    }
  };
  const refreshProfile = async (date: string): Promise<void> => {
    const version = row;
    await check();
    const next = await platform.profile(input, date);
    await check();
    if (row !== version) return;
    if (!next?.onboarding_completed) {
      reset();
      throw Error('Missing completed profile.');
    }
    profileSaved(next);
  };
  const readStatus = async (notify: boolean): Promise<void> => {
    await check();
    const state = await platform.status();
    await check();
    if (state.reason === 'session_revoked') {
      reset();
      throw Error('Signed-in session revoked.');
    }
    const previous = revision;
    revision = Math.max(revision, state.remoteRevision ?? 0);
    if (notify && revision > previous && publish()) callbacks.changed();
  };
  let networkEvent = 0;
  const network = platform.network((connected) => {
    const latest = ++networkEvent;
    if (publish())
      task('network account', async () => {
        await check();
        if (publish() && latest === networkEvent) callbacks.online(connected);
      });
  });
  try {
    await check();
    photo = await platform.onPhoto(() => {
      if (!publish()) return;
      if (!started) {
        pendingRestore = true;
        return;
      }
      task('photo restore', async () => {
        await check();
        if (publish()) callbacks.restored();
      });
    });
    await check();
    const db = await platform.database(input, check);
    await refreshProfile(localIsoDate());
    await readStatus(false).catch(() => undefined);
    await check();
    const refreshReminders = (permissionGranted?: true): Promise<void> => {
      const token = ++reminderVersion;
      const verify = async (): Promise<boolean> => {
        if (!publish() || token !== reminderVersion) return false;
        await check();
        return publish() && token === reminderVersion;
      };
      const work = reminderTail.then(async () => {
        if (await verify())
          await platform.reminders(input.ownerId, row, db, verify, permissionGranted);
      });
      reminderTail = work.catch(() => undefined);
      return work;
    };
    const host: SignedInHost = {
      binding: () => (active ? binding : null),
      reminders: () => task('reminders', refreshReminders),
      day: (_now, date) => {
        if (publish()) callbacks.day(date);
        const work = profileTail.then(() => refreshProfile(date));
        profileTail = work.catch(() => undefined);
        task('profile refresh', () => work);
      },
      status: () => {
        if (refreshing) return;
        refreshing = readStatus(true).finally(() => {
          refreshing = null;
        });
        const work = refreshing;
        task('sync status', () => work);
      },
      splash: platform.splash,
      statusBar: platform.statusBar,
      network,
      cleanAi: () =>
        task('retention', async () => {
          await check();
          await db.cleanAi();
        }),
      seed: () =>
        task('catalog seed', async () => {
          await check();
          await platform.seed(input, check);
        }),
    };
    documentHandle = acquireSignedInDocument(
      document,
      binding,
      host,
      module.createSignedInRuntime as () => SignedInPolicy,
    );
    documentHandle.databaseReady();
    return {
      profileSaved,
      refreshReminders,
      start: () => {
        if (!publish() || started) return;
        started = true;
        documentHandle!.start();
        if (pendingRestore) {
          pendingRestore = false;
          task('photo restore', async () => {
            await check();
            if (publish()) callbacks.restored();
          });
        }
      },
      dispose: close,
      handoff: () => {
        if (!active || detached) return;
        detached = true;
        reminderVersion++;
        if (photo) {
          void photo.remove().catch(() => undefined);
          photo = undefined;
        }
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
