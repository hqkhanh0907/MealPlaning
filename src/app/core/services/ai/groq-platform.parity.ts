import { loadLeptosModule } from '../../leptos-module';
import { z } from 'zod';
import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../../account/account-session';
import { GroqClient } from './groq-client';
import { GroqCredentials, NATIVE_GROQ } from './groq-credentials';
import { dashboardGroqInsight, dashboardGroqPhoto, dashboardGroqStatus } from './dashboard-groq';
import { AiRequestError } from './ai-request-error';
import {
  generateAndroidGroq,
  GroqHttpFailure,
  NativeGroqError,
  type GroqMessage,
  type GroqSendOptions,
} from './groq-platform';

describe('native Groq request contract on the WebView', () => {
  const ownerId = 'aaaaaaaaaaaaaaa',
    generation = 'device-session';
  const schema = z.object({ text: z.string().trim() }).strict();
  const lease = { ownerId, generation, isCurrent: () => true };
  const photo: GroqMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Ảnh 🥢' },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAE=' } },
      ],
    },
  ];
  const request = { name: 'food_photo_analysis', schema, messages: photo, timeoutMs: 60000 };
  it('dispatches from WASM once without reserializing multimodal messages and preserves UTF-16 content', async () => {
    const module = (await loadLeptosModule()) as unknown as {
      AndroidGroqRequest: {
        prototype: { send: (...args: unknown[]) => unknown; read: (response: unknown) => unknown };
      };
    };
    const send = spyOn(module.AndroidGroqRequest.prototype, 'send').and.callThrough(),
      read = spyOn(module.AndroidGroqRequest.prototype, 'read').and.callThrough();
    const contents = ' \uD800🥢\uDC00 ';
    const transport = jasmine
      .createSpy('local Android transport')
      .and.callFake(async (options: GroqSendOptions) => {
        expect(options.ownerId).toBe(ownerId);
        expect(options.generation).toBe(generation);
        expect(options.timeoutMs).toBe(60000);
        const payload = options.payload as {
          messages: GroqMessage[];
          model: string;
          max_completion_tokens?: number;
          response_format: unknown;
        };
        expect(payload.messages).toBe(photo);
        expect(payload.messages[0].content).toBe(photo[0].content);
        expect(payload.model).toBe('qwen/qwen3.8-27b');
        expect(Object.hasOwn(payload, 'max_completion_tokens')).toBeFalse();
        expect(payload.response_format).toEqual({
          type: 'json_schema',
          json_schema: {
            name: request.name,
            strict: true,
            schema: schema.toJSONSchema({ target: 'draft-7' }),
          },
        });
        return { status: 200, content: '{"text":' + JSON.stringify(contents) + '}' };
      });
    const result = generateAndroidGroq(request, lease, { generate: transport });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await result).toEqual({ text: contents.trim() });
    expect(send).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('discards successes and failures from a changed session and does not retry when a key rotates', async () => {
    await loadLeptosModule();
    let valid = true;
    const scoped = { ...lease, isCurrent: () => valid };
    const native = jasmine.createSpy('native').and.callFake(async () => {
      valid = false;
      return { status: 200, content: '{"text":"old"}' };
    });
    await expectAsync(
      generateAndroidGroq(request, scoped, { generate: native }),
    ).toBeRejectedWithError(NativeGroqError, /thay đổi/);
    valid = true;
    native.and.callFake(async () => {
      valid = false;
      throw { code: 'groq_timeout' };
    });
    await expectAsync(
      generateAndroidGroq(request, scoped, { generate: native }),
    ).toBeRejectedWithError(NativeGroqError, /thay đổi/);
    valid = true;
    native.and.rejectWith({ code: 'groq_session_changed', message: 'synthetic private payload' });
    await expectAsync(
      generateAndroidGroq(request, scoped, { generate: native }),
    ).toBeRejectedWithError(NativeGroqError, /thay đổi/);
    valid = false;
    await expectAsync(
      generateAndroidGroq(request, scoped, { generate: native }),
    ).toBeRejectedWithError(NativeGroqError, /thay đổi/);
    await expectAsync(
      generateAndroidGroq(request, null, { generate: native }),
    ).toBeRejectedWithError(NativeGroqError, /Đăng nhập/);
    expect(native).toHaveBeenCalledTimes(3);
  });
  it('rejects non-success HTTP before decoding and retains schema and parse failures', async () => {
    await loadLeptosModule();
    const native = jasmine.createSpy('native');
    for (const status of [0, 199, 300, 401, 402, 403, 429, 500]) {
      native.and.resolveTo({ status, content: 'invalid private response' });
      await expectAsync(
        generateAndroidGroq(request, lease, { generate: native }),
      ).toBeRejectedWithError(GroqHttpFailure, 'Groq HTTP ' + status);
    }
    native.and.resolveTo({ status: 200, content: 'not json' });
    await expectAsync(
      generateAndroidGroq(request, lease, { generate: native }),
    ).toBeRejectedWithError(SyntaxError);
    native.and.resolveTo({ status: 200, content: '{"unexpected":true}' });
    await expectAsync(generateAndroidGroq(request, lease, { generate: native })).toBeRejectedWith(
      jasmine.any(z.ZodError),
    );
    native.and.resolveTo({ status: 204 });
    await expectAsync(generateAndroidGroq(request, lease, { generate: native })).toBeRejectedWith(
      jasmine.any(z.ZodError),
    );
    expect(native).toHaveBeenCalledTimes(11);
  });
  it('uses the same WASM bridge in GroqClient and preserves its Angular error types and missing-key refresh', async () => {
    const module = (await loadLeptosModule()) as unknown as {
      AndroidGroqRequest: { prototype: { send: (...args: unknown[]) => unknown } };
    };
    const send = spyOn(module.AndroidGroqRequest.prototype, 'send').and.callThrough();
    const generate = jasmine
      .createSpy('native generate')
      .and.resolveTo({ status: 200, content: '{"text":" result "}' });
    const refresh = jasmine.createSpy('credential refresh').and.resolveTo();
    const owner = { id: ownerId, name: 'An', username: 'test' };
    let gen = generation;
    const http = jasmine.createSpyObj<HttpClient>('HTTP', ['post']);
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: GroqCredentials, useValue: { supported: true, refresh } },
        {
          provide: AccountSession,
          useValue: { current: () => owner, nativeGeneration: () => gen },
        },
        { provide: NATIVE_GROQ, useValue: { generate } },
      ],
    });
    const client = TestBed.inject(GroqClient);
    expect(await client.generate('test', schema, photo, 30000, 1024)).toEqual({ text: 'result' });
    expect(generate.calls.argsFor(0)[0].generation).toBe(generation);
    generate.and.resolveTo({ status: 429, content: 'not JSON' });
    await expectAsync(client.generate('test', schema, photo, 30000)).toBeRejectedWith(
      jasmine.any(HttpErrorResponse),
    );
    generate.and.rejectWith({ code: 'groq_not_configured' });
    await expectAsync(client.generate('test', schema, photo, 30000)).toBeRejectedWithError(
      NativeGroqError,
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    generate.and.callFake(async () => {
      gen = 'replacement';
      return { status: 200, content: '{"text":"old"}' };
    });
    await expectAsync(client.generate('test', schema, photo, 30000)).toBeRejectedWithError(
      /thay đổi/,
    );
    expect(send).toHaveBeenCalledTimes(4);
    expect(http.post).not.toHaveBeenCalled();
  });
  it('serves standalone Dashboard insight and photo using the real shared feature rules', async () => {
    await loadLeptosModule();
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const status = jasmine.createSpy('status').and.resolveTo({ configured: true });
    expect(await dashboardGroqStatus(ownerId, { status })).toBeTrue();
    expect(status).toHaveBeenCalledOnceWith({ ownerId });
    const metrics = { calories: 500, protein: 30, carbs: 50, fat: 12, fiber: 8 };
    const input = {
      date: '2026-11-28',
      level: 'beginner' as const,
      totals: metrics,
      logged: metrics,
      targets: metrics,
      workoutVolumeKg: 642.5,
      workoutStreakWeeks: 3,
    };
    const generate = jasmine.createSpy('transport').and.resolveTo({
      status: 200,
      content: JSON.stringify({
        tone: 'success',
        title: '  Bữa trưa  ',
        body: '  Đủ chất.  ',
        action: '  Mở lịch.  ',
      }),
    });
    expect(await dashboardGroqInsight(lease, input, { generate })).toEqual({
      tone: 'success',
      title: 'Bữa trưa',
      body: 'Đủ chất.',
      action: 'Mở lịch.',
    });
    const first = generate.calls.argsFor(0)[0];
    expect(first.payload.messages[1].content).toContain('642,5 kg');
    expect(first.timeoutMs).toBe(30000);
    const item = {
      name: '  Cháo  ',
      estimated_grams: 100,
      calories: 90,
      protein: 2,
      carbs: 17,
      fat: 1,
      fiber: 2,
      confidence: 'high',
      warning: ' Gợi ý. ',
    };
    generate.and.resolveTo({
      status: 200,
      content: JSON.stringify({
        items: [item],
        overall_confidence: 'high',
        image_quality_warning: '   ',
      }),
    });
    const image = { mimeType: 'image/png', data: 'AAE=' };
    expect(await dashboardGroqPhoto(lease, image, 'bữa sáng', { generate })).toEqual({
      overallConfidence: 'high',
      imageQualityWarning: null,
      items: [
        {
          name: 'Cháo',
          estimatedGrams: 100,
          calories: 90,
          protein: 2,
          carbs: 17,
          fat: 1,
          fiber: 2,
          confidence: 'high',
          warning: 'Gợi ý.',
        },
      ],
    });
    const second = generate.calls.argsFor(1)[0];
    expect(second.timeoutMs).toBe(60000);
    expect(second.payload.messages[0].content[1].image_url.url).toBe('data:image/png;base64,AAE=');
    generate.and.resolveTo({
      status: 200,
      content: '{"items":[],"overall_confidence":"low","image_quality_warning":null}',
    });
    await expectAsync(dashboardGroqPhoto(lease, image, 'meal', { generate })).toBeRejectedWithError(
      AiRequestError,
      'Chưa nhận diện được món ăn. Hãy thử ảnh khác.',
    );
    generate.and.resolveTo({ status: 403, content: 'private native detail' });
    await expectAsync(dashboardGroqInsight(lease, input, { generate })).toBeRejectedWithError(
      AiRequestError,
      'Groq từ chối khóa. Hãy kiểm tra quyền truy cập của khóa Groq.',
    );
    expect(generate).toHaveBeenCalledTimes(4);
  });
});
