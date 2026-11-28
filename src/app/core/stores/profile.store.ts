import { computed, inject, Injectable, linkedSignal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../account/account-session';
import { UserProfile } from '../models/user-profile.model';
import { UserProfileRepository } from '../repositories/user-profile.repository';
import { updateMeasurementTargets } from '../services/profile/profile-measurement-update';

@Injectable({ providedIn: 'root' })
export class ProfileStore {
  private readonly repo = inject(UserProfileRepository);
  private readonly session = Capacitor.getPlatform() === 'android' ? inject(AccountSession) : null;
  private pending: Promise<void> = Promise.resolve();
  readonly profile = linkedSignal<string | null | undefined, UserProfile | null>({
    source: () => this.session?.dataBinding(),
    computation: () => null,
  });
  readonly isOnboardingComplete = computed(() => !!this.profile()?.onboarding_completed);

  loadProfile(onDate?: Date): Promise<void> {
    return this.inOrder((guard) => this.refresh(() => this.repo.getProfile(), onDate, guard));
  }

  refreshTargets(onDate?: Date): Promise<void> {
    return this.inOrder(async (guard) => {
      const current = this.profile();
      if (!current) return;
      await this.refresh(() => current, onDate, guard, current);
    });
  }

  saveOnboardingProfile(
    data: Omit<UserProfile, 'id' | 'created_at' | 'updated_at'>,
  ): Promise<void> {
    return this.inOrder(async (guard) => {
      const saved = await this.repo.insert(data);
      guard();
      await this.refresh(() => saved, undefined, guard);
    });
  }

  updateProfile(patch: Partial<UserProfile>): Promise<void> {
    return this.inOrder(async (guard) => {
      await this.repo.update(patch);
      guard();
      const fresh = await this.repo.getProfile();
      guard();
      this.profile.set(fresh);
    });
  }

  private async refresh(
    read: () => UserProfile | null | Promise<UserProfile | null>,
    onDate: Date | undefined,
    guard: () => void,
    current?: UserProfile,
  ): Promise<void> {
    if (this.session) {
      const native = await this.repo.refreshTargetsOn(onDate ?? new Date());
      guard();
      if (native.native) {
        if (!current || !native.value || !sameProfile(current, native.value)) {
          this.profile.set(native.value);
        }
        return;
      }
    }
    let profile = await read();
    guard();
    if (profile) {
      const today = onDate ?? new Date();
      const patch = updateMeasurementTargets(profile, {}, today);
      if (Object.keys(patch).length) {
        await this.repo.update(patch, today);
        guard();
        profile = await this.repo.getProfile();
        guard();
      }
    }
    this.profile.set(profile);
  }

  private inOrder(work: (guard: () => void) => Promise<void>): Promise<void> {
    const binding = this.session?.dataBinding();
    const guard = (): void => {
      if (binding !== this.session?.dataBinding()) throw Error('Profile account changed.');
    };
    const result = this.pending.then(() => {
      guard();
      return work(guard);
    });
    this.pending = result.catch(() => undefined);
    return result;
  }
}

function sameProfile(a: UserProfile, b: UserProfile): boolean {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    (Object.keys(a) as (keyof UserProfile)[]).every((key) => a[key] === b[key])
  );
}
