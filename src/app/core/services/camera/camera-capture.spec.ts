import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import type { RestoredListener } from '@capacitor/app';
import { CameraResultType, CameraSource } from '@capacitor/camera';
import {
  CAMERA_PLUGIN,
  CameraCapture,
  PHOTO_RESTORED,
  type CameraPluginLike,
} from './camera-capture';
import {
  NATIVE_PHOTO,
  type NativePhoto,
  type PhotoContext,
  type RecoverablePhoto,
} from './photo-recovery';

const ctx: PhotoContext = { ownerId: 'aaaaaaaaaaaaaaa', date: '2026-11-28', mealType: 'lunch' };
const image = { data: 'fixture-bytes', mimeType: 'image/png' as const };
const ready: RecoverablePhoto = {
  ...ctx,
  captureId: 'id-a',
  state: 'ready',
  requiresConfirmation: false,
  image,
};

describe('CameraCapture', () => {
  let native: jasmine.SpyObj<NativePhoto>, camera: jasmine.SpyObj<CameraPluginLike>;
  beforeEach(() => {
    native = jasmine.createSpyObj<NativePhoto>('native', [
      'capture',
      'pending',
      'read',
      'save',
      'discard',
    ]);
    camera = jasmine.createSpyObj<CameraPluginLike>('camera', ['getPhoto']);
    TestBed.configureTestingModule({
      providers: [
        { provide: NATIVE_PHOTO, useValue: native },
        { provide: CAMERA_PLUGIN, useValue: camera },
      ],
    });
  });
  it('captures with immutable context and reads a receipt only for the initiating owner', async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    native.capture.and.resolveTo({ captureId: 'id-a' });
    native.read.and.resolveTo(ready);
    const c = TestBed.inject(CameraCapture);
    expect(await c.captureForMeal(ctx)).toEqual(ready);
    expect(native.capture).toHaveBeenCalledOnceWith(ctx);
    expect(native.read).toHaveBeenCalledOnceWith({
      captureId: 'id-a',
      ownerId: ctx.ownerId,
      confirmSameOwner: false,
    });
    expect(camera.getPhoto).not.toHaveBeenCalled();
    native.read.and.resolveTo({ ...ready, ownerId: 'bbbbbbbbbbbbbbb' });
    await expectAsync(c.read(ctx.ownerId, 'id-a', true)).toBeRejectedWithError(
      'Tài khoản ảnh đã thay đổi.',
    );
    native.pending.and.resolveTo({
      ownerId: ctx.ownerId,
      items: [{ ...ready, ownerId: 'bbbbbbbbbbbbbbb' }],
    });
    await expectAsync(c.pending(ctx.ownerId)).toBeRejectedWithError('Tài khoản ảnh đã thay đổi.');
  });
  it('observes restoration before login without reading an image or replaying another plugin', async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    let restored!: RestoredListener;
    const attach = jasmine.createSpy().and.callFake(async (cb: RestoredListener) => {
      restored = cb;
      return { remove: () => Promise.resolve() };
    });
    TestBed.overrideProvider(PHOTO_RESTORED, { useValue: attach });
    const c = TestBed.inject(CameraCapture);
    await Promise.all([c.listenForRestore(), c.listenForRestore()]);
    expect(attach).toHaveBeenCalledTimes(1);
    restored({
      pluginId: 'Camera',
      methodName: 'getPhoto',
      success: true,
      data: { base64String: 'do not consume' },
    });
    expect(c.restoreVersion()).toBe(0);
    restored({
      pluginId: 'MealPlanPhoto',
      methodName: 'capture',
      success: true,
      data: { captureId: 'id-a' },
    });
    expect(c.restoreVersion()).toBe(1);
    expect(native.pending).not.toHaveBeenCalled();
    expect(native.read).not.toHaveBeenCalled();
    expect(native.save).not.toHaveBeenCalled();
  });
  it('preserves web prompt, resize, quality and format behavior', async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('web');
    const c = TestBed.inject(CameraCapture);
    for (const [format, mimeType] of [
      ['png', 'image/png'],
      ['webp', 'image/webp'],
      ['jpeg', 'image/jpeg'],
    ]) {
      camera.getPhoto.and.resolveTo({ format, base64String: 'fixture', saved: false });
      expect((await c.captureForMeal(ctx)).image).toEqual({
        data: 'fixture',
        mimeType,
      } as RecoverablePhoto['image']);
    }
    expect(camera.getPhoto.calls.mostRecent().args[0]).toEqual({
      quality: 85,
      width: 1024,
      height: 1024,
      allowEditing: false,
      resultType: CameraResultType.Base64,
      source: CameraSource.Prompt,
      promptLabelHeader: 'Ảnh món ăn',
      promptLabelPhoto: 'Chọn từ thư viện',
      promptLabelPicture: 'Chụp ảnh',
      promptLabelCancel: 'Hủy',
    });
    camera.getPhoto.and.rejectWith(new Error('User cancelled photos app'));
    await expectAsync(c.captureForMeal(ctx)).toBeRejectedWithError(/cancelled/);
    expect(native.capture).not.toHaveBeenCalled();
  });
});
