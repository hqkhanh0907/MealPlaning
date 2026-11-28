import { inject, Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { ProfileData } from '../account/profile-data';
import { Database } from '../services/database/database';
import { ProfileRows } from './profile-rows';
export type { WeightLogEntry } from './profile-rows';

@Injectable({ providedIn: 'root' })
export class UserProfileRepository extends ProfileRows {
  constructor() {
    super(inject(Database), Capacitor.getPlatform() === 'android' ? inject(ProfileData) : null);
  }
}
