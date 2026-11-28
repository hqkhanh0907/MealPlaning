import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import type { z } from 'zod';
import { groqApiKey } from '../../../../environments/groq-development';
import { AccountSession } from '../../account/account-session';
import { GroqCredentials, NATIVE_GROQ } from './groq-credentials';
import {
  generateAndroidGroq,
  groqPayload,
  GroqHttpFailure,
  NativeGroqError,
  type GroqMessage,
} from './groq-platform';

export const GROQ_API_KEY = new InjectionToken<string>('GROQ_API_KEY', {
  providedIn: 'root',
  factory: () => groqApiKey,
});

@Injectable({ providedIn: 'root' })
export class GroqClient {
  private readonly http = inject(HttpClient);
  private readonly credentials = inject(GroqCredentials);
  private readonly key = this.credentials.supported ? '' : inject(GROQ_API_KEY).trim();
  private readonly account = inject(AccountSession);
  private readonly native = inject(NATIVE_GROQ);

  async generate<T>(
    name: string,
    schema: z.ZodType<T>,
    messages: GroqMessage[],
    timeoutMs: number,
    maxOutputTokens?: number,
  ): Promise<T> {
    if (this.credentials.supported) {
      const account = this.account.current();
      const generation = this.account.nativeGeneration?.();
      const lease = account
        ? {
            ownerId: account.id,
            generation,
            isCurrent: () =>
              this.account.current() === account &&
              this.account.nativeGeneration?.() === generation,
          }
        : null;
      try {
        return await generateAndroidGroq(
          { name, schema, messages, timeoutMs, maxOutputTokens },
          lease,
          this.native,
        );
      } catch (error) {
        if (error instanceof GroqHttpFailure) throw new HttpErrorResponse({ status: error.status });
        if (
          error instanceof NativeGroqError &&
          error.code === 'groq_not_configured' &&
          lease?.isCurrent()
        )
          void this.credentials.refresh();
        throw error;
      }
    }
    const payload = groqPayload(
      name,
      schema.toJSONSchema({ target: 'draft-7' }),
      messages,
      maxOutputTokens,
    );
    const content = await this.generateWeb(payload, timeoutMs);
    return schema.parse(typeof content === 'string' ? JSON.parse(content) : null);
  }

  private async generateWeb(payload: object, timeoutMs: number): Promise<unknown> {
    const request = this.http.post<{ choices?: { message?: { content?: unknown } }[] }>(
      'https://api.groq.com/openai/v1/chat/completions',
      payload,
      { headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' } },
    );
    const response = await firstValueFrom(request.pipe(timeout(timeoutMs)));
    return response?.choices?.[0]?.message?.content;
  }
}
