import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { IngredientRepository } from '../repositories/ingredient.repository';
import { Database } from '../services/database/database';
import { AccountSession } from './account-session';
import { CATALOG_WRITE_PORT } from './catalog-write';
import type { CatalogMutation } from './catalog-write';
import type { DataPort } from './bound-data';

const an = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
const binh = { id: 'bbbbbbbbbbbbbbb', username: 'binh', name: 'Bình' };
const input = {
  name: 'Đậu',
  category: 'Khác',
  source: 'ai' as const,
  calories: 91,
  protein: 3,
  carbs: 2.5,
  fat: 1,
  fiber: 0,
};

describe('ingredient writes on Android', () => {
  const current = signal(an);
  const generation = signal('one');
  const binding = { ownerId: an.id, generation: 'one', reason: '' };
  const apply = jasmine.createSpy<DataPort<CatalogMutation>['apply']>('apply');
  const local = { execute: jasmine.createSpy('execute'), getOne: jasmine.createSpy('getOne') };
  let repo: IngredientRepository;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    current.set(an);
    generation.set('one');
    apply.calls.reset();
    local.execute.calls.reset();
    local.getOne.calls.reset();
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: local },
        {
          provide: AccountSession,
          useValue: { current, dataBinding: generation, nativeGeneration: generation },
        },
        { provide: CATALOG_WRITE_PORT, useValue: { binding: async () => binding, apply } },
      ],
    });
    repo = TestBed.inject(IngredientRepository);
  });
  it('keeps the UUID, source and fractional nutrients and accepts a display-name change during commit', async () => {
    apply.and.callFake(async ({ command }) => {
      current.set({ ...an, name: 'An Nguyễn' });
      return {
        ...binding,
        value:
          command.op === 'insertIngredient'
            ? { ...input, id: command.id, created_at: '2026-11-28', updated_at: null }
            : null,
      };
    });
    const added = await repo.insert(input);
    expect(added.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(added.carbs).toBe(2.5);
    await repo.update(added.id, { name: 'Đậu đỏ' });
    await repo.delete(added.id);
    expect(apply.calls.allArgs().map(([req]) => req.command)).toEqual([
      { op: 'insertIngredient', id: added.id, data: input },
      { op: 'updateIngredient', id: added.id, data: { name: 'Đậu đỏ' } },
      { op: 'deleteIngredient', id: added.id },
    ]);
    expect(local.execute).not.toHaveBeenCalled();
  });
  it('rejects a new native generation for the same owner before it can write', async () => {
    generation.set('prior-generation');
    apply.and.resolveTo({ ...binding, value: null });
    await expectAsync(repo.delete('first')).toBeRejectedWithError(/account changed/i);
    expect(apply).not.toHaveBeenCalled();
    expect(local.execute).not.toHaveBeenCalled();
  });
  it('keeps a failed native write out of the fallback and discards replies from a previous generation', async () => {
    apply.and.rejectWith({ code: 'catalog_data_error', message: 'commit acknowledgement lost' });
    await expectAsync(repo.insert(input)).toBeRejected();
    apply.and.callFake(async () => {
      current.set(binh);
      generation.set('two');
      return { ...binding, value: null };
    });
    await expectAsync(repo.delete('first')).toBeRejectedWithError(/account changed/i);
    expect(local.execute).not.toHaveBeenCalled();
    expect(local.getOne).not.toHaveBeenCalled();
  });
});
