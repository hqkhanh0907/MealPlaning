import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from './account-session';
import { CATALOG_WRITE_PORT } from './catalog-write';
import { DishRepository } from '../repositories/dish.repository';
import { Database } from '../services/database/database';

describe('Android recipe data', () => {
  const actor = { id: 'aaaaaaaaaaaaaaa', username: 'an', name: 'An' };
  const bound = { ownerId: actor.id, generation: 'one', reason: '' };
  let identity = actor;
  let generation = 'one';
  const fake = {
    hasActiveTransaction: false,
    query: jasmine.createSpy('SQL query'),
    execute: jasmine.createSpy('SQL execute'),
  };
  const apply = jasmine.createSpy('plugin apply');
  const binding = jasmine.createSpy('plugin binding');
  let repo: DishRepository;
  beforeEach(() => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    identity = actor;
    generation = 'one';
    fake.hasActiveTransaction = false;
    for (const spy of [fake.query, fake.execute, apply, binding]) {
      spy.calls.reset();
      spy.and.stub();
    }
    binding.and.resolveTo(bound);
    TestBed.configureTestingModule({
      providers: [
        { provide: Database, useValue: fake },
        {
          provide: AccountSession,
          useValue: {
            current: () => identity,
            dataBinding: () => JSON.stringify([identity.id, generation]),
            nativeGeneration: () => generation,
          },
        },
        { provide: CATALOG_WRITE_PORT, useValue: { binding, apply } },
      ],
    });
    repo = TestBed.inject(DishRepository);
  });
  it('keeps a result when only the account display name changes', async () => {
    apply.and.callFake(async () => {
      identity = { ...actor, name: 'An Nguyễn' };
      return { ...bound, value: [] };
    });
    expect(await repo.list()).toEqual([]);
    expect(fake.query).not.toHaveBeenCalled();
  });
  it('reads from the open application transaction when it starts during a native read', async () => {
    apply.and.callFake(async () => {
      fake.hasActiveTransaction = true;
      return { ...bound, value: [{ id: 'committed' }] };
    });
    fake.query.and.resolveTo([{ id: 'uncommitted' }]);
    expect((await repo.list()).map((x) => x.id)).toEqual(['uncommitted']);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(fake.query).toHaveBeenCalledTimes(1);
  });
  it('does not fetch a recipe for a new session after writing in the previous one', async () => {
    apply.and.callFake(async () => {
      generation = 'two';
      return { ...bound, value: null };
    });
    const item = { ingredient_id: 'rice', gram_weight: 80 };
    await expectAsync(
      repo.insert(
        {
          name: 'Cơm',
          description: null,
          type: 'ingredient_based',
          source: 'custom',
          servings: 1,
          image_url: null,
        },
        [item],
        'first',
      ),
    ).toBeRejectedWithError(/account changed/i);
    expect(apply.calls.allArgs().map(([r]) => r.command.op)).toEqual(['insertRecipe']);
    expect(fake.query).not.toHaveBeenCalled();
  });
  it('does not replay a delete with an unknown outcome', async () => {
    apply.and.rejectWith({ code: 'catalog_data_error', message: 'reply lost' });
    await expectAsync(repo.delete('dish')).toBeRejected();
    expect(fake.execute).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
