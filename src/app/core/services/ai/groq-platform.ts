import { registerPlugin } from '@capacitor/core';
import type { z } from 'zod';
import { loadedLeptosModule } from '../../leptos-module';

export interface GroqStatus {
  readonly configured: boolean;
  readonly cancelled?: boolean;
}
interface OwnerOptions {
  readonly ownerId: string;
  readonly generation?: string;
}
export interface GroqSendOptions extends OwnerOptions {
  readonly payload: object;
  readonly timeoutMs: number;
}
interface GroqReply {
  readonly status: number;
  readonly content?: string;
}
export interface NativeGroq {
  status(options: OwnerOptions): Promise<GroqStatus>;
  configure(options: OwnerOptions): Promise<GroqStatus>;
  clear(options: OwnerOptions): Promise<GroqStatus>;
  generate(options: GroqSendOptions): Promise<GroqReply>;
}
export const rawGroq = registerPlugin<NativeGroq>('MealPlanGroq');

const nativeErrorMessages = {
  groq_no_session: 'Đăng nhập để dùng Groq.',
  groq_session_changed: 'Tài khoản đã thay đổi. Hãy thử lại.',
  groq_not_configured: 'Thêm khóa Groq trong Cài đặt, mục AI.',
  groq_timeout: 'Groq mất quá nhiều thời gian để phản hồi. Hãy thử lại.',
  groq_unavailable: 'Không kết nối được với Groq. Hãy kiểm tra mạng.',
  groq_invalid_response: 'Groq trả về kết quả không hợp lệ. Hãy thử lại.',
  groq_invalid_request: 'Chưa thể gửi yêu cầu tới Groq. Hãy thử lại.',
} as const;
export class NativeGroqError extends Error {
  constructor(readonly code: keyof typeof nativeErrorMessages) {
    super(nativeErrorMessages[code]);
  }
}
export function nativeGroqError(error: unknown): NativeGroqError {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    Object.hasOwn(nativeErrorMessages, error.code)
  ) {
    return new NativeGroqError(error.code as keyof typeof nativeErrorMessages);
  }
  return new NativeGroqError('groq_unavailable');
}
export class GroqHttpFailure extends Error {
  constructor(readonly status: number) {
    super('Groq HTTP ' + status);
  }
}

export interface GroqMessage {
  role: 'system' | 'user';
  content:
    | string
    | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];
}
export interface GroqRequest<T> {
  name: string;
  schema: z.ZodType<T>;
  messages: GroqMessage[];
  timeoutMs: number;
  maxOutputTokens?: number;
}
export interface GroqLease {
  ownerId: string;
  generation?: string;
  isCurrent(): boolean;
}
export function groqTextMessages(prompt: string, systemInstruction?: string): GroqMessage[] {
  return [
    ...(systemInstruction ? [{ role: 'system' as const, content: systemInstruction }] : []),
    { role: 'user', content: prompt },
  ];
}
export function groqPayload(
  name: string,
  schema: object,
  messages: GroqMessage[],
  maxOutputTokens?: number,
): object {
  return {
    model: 'qwen/qwen3.8-27b',
    response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
    ...(maxOutputTokens ? { max_completion_tokens: maxOutputTokens } : {}),
    messages,
  };
}

interface PreparedGroq {
  send(transport: (args: GroqSendOptions) => Promise<GroqReply>): Promise<GroqReply>;
  read(response: GroqReply): unknown;
  free(): void;
}

export async function generateAndroidGroq<T>(
  request: GroqRequest<T>,
  lease: GroqLease | null,
  native: Pick<NativeGroq, 'generate'> = rawGroq,
  module: unknown = loadedLeptosModule(),
): Promise<T> {
  const schema = request.schema.toJSONSchema({ target: 'draft-7' });
  if (!lease) throw new NativeGroqError('groq_no_session');
  if (!lease.isCurrent()) throw new NativeGroqError('groq_session_changed');
  const args = {
    ownerId: lease.ownerId,
    ...(lease.generation === undefined ? {} : { generation: lease.generation }),
  };
  const wasm: PreparedGroq | null =
    module &&
    typeof module === 'object' &&
    'prepareAndroidGroq' in module &&
    typeof module.prepareAndroidGroq === 'function'
      ? (module.prepareAndroidGroq({
          ...args,
          name: request.name,
          schema,
          messages: request.messages,
          maxOutputTokens: request.maxOutputTokens,
          timeoutMs: request.timeoutMs,
        }) as PreparedGroq)
      : null;
  try {
    let response: GroqReply;
    try {
      response = await (wasm
        ? wasm.send((options) => native.generate(options))
        : native.generate({
            ...args,
            payload: groqPayload(request.name, schema, request.messages, request.maxOutputTokens),
            timeoutMs: request.timeoutMs,
          }));
    } catch (error) {
      if (!lease.isCurrent()) throw new NativeGroqError('groq_session_changed');
      throw nativeGroqError(error);
    }
    if (!lease.isCurrent()) throw new NativeGroqError('groq_session_changed');
    let value: unknown;
    if (wasm) {
      try {
        value = wasm.read(response);
      } catch (error) {
        if (typeof error === 'number') throw new GroqHttpFailure(error);
        throw error;
      }
    } else {
      if (response.status < 200 || response.status >= 300)
        throw new GroqHttpFailure(response.status);
      value = typeof response.content === 'string' ? JSON.parse(response.content) : null;
    }
    return request.schema.parse(value);
  } finally {
    wasm?.free();
  }
}
