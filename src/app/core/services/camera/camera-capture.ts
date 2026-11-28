import { DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';
import { App, type RestoredListener } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { v4 as uuid } from 'uuid';
import type { MealType } from '../../models/meal-plan.types';
import type { PhotoMealPortion } from '../../models/photo-meal';
import {
  NATIVE_PHOTO,
  type PendingPhoto,
  type PhotoContext,
  type RecoverablePhoto,
} from './photo-recovery';
export type { PendingPhoto, PhotoContext, RecoverablePhoto } from './photo-recovery';
import { Camera, CameraResultType, CameraSource, type Photo } from '@capacitor/camera';

export interface CapturedImage {
  readonly data: string;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface CameraPluginLike {
  getPhoto(options: {
    quality: number;
    allowEditing: boolean;
    resultType: CameraResultType.Base64;
    source: CameraSource.Prompt;
    promptLabelHeader: string;
    promptLabelPhoto: string;
    promptLabelPicture: string;
    promptLabelCancel: string;
    width: number;
    height: number;
  }): Promise<Photo>;
}

export const CAMERA_PLUGIN = new InjectionToken<CameraPluginLike>('CAMERA_PLUGIN', {
  providedIn: 'root',
  factory: () => ({ getPhoto: (options) => Camera.getPhoto(options) }),
});

export const PHOTO_RESTORED = new InjectionToken<
  (listener: RestoredListener) => Promise<PluginListenerHandle>
>('Meal photo restore listener', {
  providedIn: 'root',
  factory: () => (listener) => App.addListener('appRestoredResult', listener),
});

@Injectable({ providedIn: 'root' })
export class CameraCapture {
  private readonly camera = inject(CAMERA_PLUGIN);
  private readonly photos = inject(NATIVE_PHOTO);
  private readonly watchRestored = inject(PHOTO_RESTORED);
  readonly nativeRecovery = Capacitor.getPlatform() === 'android';
  private readonly revision = signal(0);
  readonly restoreVersion = this.revision.asReadonly();
  private listener?: Promise<PluginListenerHandle>;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      void this.listener?.then((handle) => handle.remove()).catch(() => undefined);
    });
  }

  async listenForRestore(): Promise<void> {
    if (!this.nativeRecovery) return;
    this.listener ??= this.watchRestored((event) => {
      if (event.pluginId === 'MealPlanPhoto' && event.methodName === 'capture')
        this.revision.update((v) => v + 1);
    }).catch((error: unknown) => {
      this.listener = undefined;
      throw error;
    });
    await this.listener;
  }
  async captureForMeal(context: PhotoContext): Promise<RecoverablePhoto> {
    if (!this.nativeRecovery)
      return {
        ...context,
        captureId: uuid(),
        state: 'ready',
        requiresConfirmation: false,
        image: await this.captureMealPhoto(),
      };
    const { captureId } = await this.photos.capture(context);
    return this.read(context.ownerId, captureId);
  }
  async pending(ownerId: string): Promise<readonly PendingPhoto[]> {
    if (!this.nativeRecovery) return [];
    const reply = await this.photos.pending({ ownerId });
    if (reply.ownerId !== ownerId || reply.items.some((item) => item.ownerId !== ownerId))
      throw new Error('Tài khoản ảnh đã thay đổi.');
    return reply.items;
  }
  async read(
    ownerId: string,
    captureId: string,
    confirmSameOwner = false,
  ): Promise<RecoverablePhoto> {
    const result = await this.photos.read({ ownerId, captureId, confirmSameOwner });
    if (result.ownerId !== ownerId || result.captureId !== captureId)
      throw new Error('Tài khoản ảnh đã thay đổi.');
    if (
      result.state !== 'ready' ||
      !result.image?.data ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(result.image.mimeType)
    )
      throw new Error('Ảnh chưa sẵn sàng.');
    return result;
  }
  save(
    ownerId: string,
    captureId: string,
    mealType: MealType,
    portions: readonly PhotoMealPortion[],
    confirmSameOwner = false,
  ): Promise<void> {
    return this.photos.save({ ownerId, captureId, mealType, portions, confirmSameOwner });
  }
  discard(ownerId: string, captureId: string): Promise<void> {
    return this.photos.discard({ ownerId, captureId });
  }

  async captureMealPhoto(): Promise<CapturedImage> {
    const photo = await this.camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.Base64,
      source: CameraSource.Prompt,
      promptLabelHeader: 'Ảnh món ăn',
      promptLabelPhoto: 'Chọn từ thư viện',
      promptLabelPicture: 'Chụp ảnh',
      promptLabelCancel: 'Hủy',
      width: 1024,
      height: 1024,
    });
    if (!photo.base64String) {
      throw new Error('CameraCapture: camera returned no image data.');
    }
    return {
      data: photo.base64String,
      mimeType: mimeFromFormat(photo.format),
    };
  }
}

function mimeFromFormat(format: string | undefined): CapturedImage['mimeType'] {
  switch (format) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    default:
      return 'image/jpeg';
  }
}
