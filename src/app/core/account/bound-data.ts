import type { AccountIdentity } from './account-session';
import type { Database } from '../services/database/database';

export interface DataAccount {
  current(): Pick<AccountIdentity, 'id'> | null;
  dataBinding(): string | null;
  nativeGeneration(): string | undefined;
}

interface Binding {
  ownerId: string;
  generation: string;
  reason: string;
}
export interface UndoReceipt {
  binding?: Binding;
}
type Confirmation = 'binding' | 'empty-receipt' | 'meal-count' | UndoReceipt;
export interface DataPort<C> {
  binding(params: { ownerId: string }): Promise<Binding>;
  apply(options: Binding & { command: C }): Promise<Binding & { value: unknown }>;
}
export type DataResult<T> = { native: false } | { native: true; value: T };
function unavailable(error: unknown, scope: string): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return code === 'UNIMPLEMENTED' || code === scope + '_native_unavailable';
}
function lostUndoBinding(error: unknown, scope: string): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return (
    !unavailable(error, scope) &&
    !(typeof code === 'string' && code.startsWith(scope + '_session_'))
  );
}
export async function accountData<T, C>(
  current: () => Pick<AccountIdentity, 'id'> | null,
  command: C,
  port: DataPort<C>,
  scope: 'profile' | 'workout' | 'seed' | 'catalog' | 'meals',
  expectedGeneration?: string,
  confirmation: Confirmation = 'binding',
): Promise<DataResult<T>> {
  const label = scope.charAt(0).toUpperCase() + scope.slice(1);
  const owner = current();
  if (!owner) throw Error(label + ' account required.');
  const assertCurrent = (): void => {
    if (current() !== owner) throw Error(label + ' account changed.');
  };
  const request = { ownerId: owner.id };
  const undo = scope === 'meals' && typeof confirmation === 'object' ? confirmation : null;
  const original = undo?.binding;
  let bound: Binding;
  try {
    bound = await port.binding(request);
  } catch (error) {
    assertCurrent();
    if (original && lostUndoBinding(error, scope)) bound = original;
    else if (!original && unavailable(error, scope)) return { native: false };
    else throw error;
  }
  assertCurrent();
  if (
    bound.ownerId !== owner.id ||
    !bound.generation ||
    (original !== undefined &&
      (bound.ownerId !== original.ownerId || bound.generation !== original.generation)) ||
    (expectedGeneration !== undefined && bound.generation !== expectedGeneration) ||
    typeof bound.reason !== 'string' ||
    bound.reason === 'session_revoked'
  )
    throw Error(label + ' account changed.');
  const same = (v: Binding): boolean =>
    v.ownerId === bound.ownerId && v.generation === bound.generation && v.reason === bound.reason;
  let reply: Binding & { value: unknown };
  try {
    reply = await port.apply({ ...bound, command });
  } catch (error) {
    assertCurrent();
    if (original || !unavailable(error, scope)) throw error;
    if (!same(await port.binding(request))) throw Error(label + ' account changed.');
    assertCurrent();
    return { native: false };
  }
  assertCurrent();
  if (!same(reply) || !Object.hasOwn(reply, 'value')) throw Error(label + ' account changed.');
  if (confirmation === 'empty-receipt') {
    if (reply.value !== null) throw Error(label + ' returned an invalid write receipt.');
    return { native: true, value: reply.value as T };
  }
  if (scope === 'meals' && confirmation === 'meal-count') {
    return { native: true, value: reply.value as T };
  }
  let confirmed: Binding;
  try {
    confirmed = await port.binding(request);
  } catch (error) {
    if (!undo || !lostUndoBinding(error, scope)) throw error;
    confirmed = bound;
  }
  if (
    confirmed.ownerId !== bound.ownerId ||
    confirmed.generation !== bound.generation ||
    typeof confirmed.reason !== 'string' ||
    confirmed.reason === 'session_revoked'
  )
    throw Error(label + ' account changed.');
  assertCurrent();
  if (undo) undo.binding = bound;
  return { native: true, value: reply.value as T };
}

export async function writeAccountData<T, C>(
  account: DataAccount,
  db: Database,
  port: DataPort<C>,
  scope: 'catalog' | 'meals',
  command: C,
  local: () => Promise<T>,
  confirmation: Confirmation = 'binding',
): Promise<T> {
  const expected = account.dataBinding();
  const owner = account.current();
  const label = scope === 'meals' ? 'Meals' : 'Catalog';
  if (!expected || !owner) throw Error(label + ' account required.');
  const current = (): Pick<AccountIdentity, 'id'> | null =>
    account.dataBinding() === expected ? owner : null;
  if (!db.hasActiveTransaction) {
    const result = await accountData<T, C>(
      current,
      command,
      port,
      scope,
      account.nativeGeneration(),
      confirmation,
    );
    if (!current()) throw Error(label + ' account changed.');
    if (result.native) return result.value;
  } else if (scope === 'meals' && typeof confirmation === 'object') {
    const original = confirmation.binding;
    const expectedGeneration = account.nativeGeneration();
    const active = await port.binding({ ownerId: owner.id });
    if (
      !current() ||
      active.ownerId !== owner.id ||
      !active.generation ||
      (expectedGeneration !== undefined && active.generation !== expectedGeneration) ||
      (original &&
        (active.ownerId !== original.ownerId || active.generation !== original.generation)) ||
      typeof active.reason !== 'string' ||
      active.reason === 'session_revoked'
    ) {
      throw Error(label + ' account changed.');
    }
    confirmation.binding = active;
  }
  const value = await local();
  if (!current()) throw Error(label + ' account changed.');
  return value;
}
