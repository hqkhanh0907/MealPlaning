import { computed, effect, inject, Injectable, InjectionToken, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AccountSession, type AccountIdentity } from '../../account/account-session';
import { nativeOwnerBinding } from '../../account/native-account';

import { rawGroq, NativeGroqError, nativeGroqError, type NativeGroq } from './groq-platform';
export { NativeGroqError, nativeGroqError, type NativeGroq } from './groq-platform';

export const NATIVE_GROQ = new InjectionToken<NativeGroq>('Native Groq', {
  providedIn: 'root',
  // Angular inspects injected objects for methods that the Capacitor proxy would intercept.
  factory: () => ({
    status: (options) => rawGroq.status(options),
    configure: (options) => rawGroq.configure(options),
    clear: (options) => rawGroq.clear(options),
    generate: (options) => rawGroq.generate(options),
  }),
});

@Injectable({ providedIn: 'root' })
export class GroqCredentials {
  private readonly account = inject(AccountSession);
  private readonly native = inject(NATIVE_GROQ);
  private readonly configuredFor = signal<AccountIdentity | null>(null);
  private pendingAccount: AccountIdentity | null = null;
  private request = 0;
  readonly supported = Capacitor.getPlatform() === 'android';
  readonly configured = computed(() => {
    const account = this.account.current();
    return account !== null && this.configuredFor() === account;
  });

  constructor() {
    if (this.supported) effect(() => void this.refresh());
  }

  async refresh(): Promise<void> {
    const account = this.account.current();
    if (!this.supported || !account || this.pendingAccount === account) return;
    const request = ++this.request;
    try {
      const { configured } = await this.native.status(
        nativeOwnerBinding(account.id, this.account.nativeGeneration?.()),
      );
      this.applyStatus(account, request, configured);
    } catch {
      this.applyStatus(account, request, false);
    }
  }

  configure(): Promise<boolean> {
    return this.change('configure');
  }

  async remove(): Promise<void> {
    await this.change('clear');
  }

  private async change(method: 'configure' | 'clear'): Promise<boolean> {
    if (!this.supported) throw new NativeGroqError('groq_unavailable');
    const account = this.account.current();
    if (!account) throw new NativeGroqError('groq_no_session');
    if (this.pendingAccount === account) return false;
    const request = ++this.request;
    this.pendingAccount = account;
    try {
      const { configured, cancelled } = await this.native[method](
        nativeOwnerBinding(account.id, this.account.nativeGeneration?.()),
      );
      return this.applyStatus(account, request, configured) && configured && !cancelled;
    } catch (error) {
      if (this.account.current() !== account) return false;
      throw nativeGroqError(error);
    } finally {
      if (this.pendingAccount === account) this.pendingAccount = null;
    }
  }

  private applyStatus(account: AccountIdentity, request: number, configured: boolean): boolean {
    if (this.account.current() !== account || this.request !== request) return false;
    this.configuredFor.set(configured ? account : null);
    return true;
  }
}
