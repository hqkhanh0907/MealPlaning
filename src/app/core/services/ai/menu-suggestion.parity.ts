import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { loadLeptosModule } from '../../leptos-module';
import type { DishListItem } from '../../models/management.model';
import { AiGeneration } from './ai-generation';
import { MenuSuggestionAi, type MenuSuggestionAiInput } from './menu-suggestion-ai';

describe('menu suggestions on Android', () => {
  const dish: DishListItem = {
    id: 'dish',
    name: 'Đậu đỏ',
    description: null,
    type: 'ingredient_based',
    source: 'custom',
    servings: 1,
    image_url: null,
    meal_tag: null,
    is_favorite: 1,
    created_at: 'created',
    updated_at: null,
    total_calories: 90.5,
    total_protein: 5,
    total_carbs: 3,
    total_fat: 1,
    total_fiber: 0.5,
  };
  const totals = { calories: 2000, protein: 96, carbs: 100, fat: 55, fiber: 25 };
  const input: MenuSuggestionAiInput = {
    date: '2026-11-28',
    mealType: 'lunch',
    dishes: [dish],
    targets: totals,
    currentTotals: { ...totals, calories: 90 },
  };
  it('sends the same provider request and projects the same dish and servings on both platforms', async () => {
    const module = await loadLeptosModule();
    expect('prepareMenuSuggestion' in module).toBeTrue();
    const platform = spyOn(Capacitor, 'getPlatform').and.returnValue('web');
    const generateText = jasmine.createSpy('generateText').and.resolveTo({
      suggestions: [
        { dish_id: 'unknown', servings: 1, reason: 'x' },
        { dish_id: 'dish', servings: 1.25, reason: '  Đủ protein  ' },
      ],
    });
    TestBed.configureTestingModule({
      providers: [{ provide: AiGeneration, useValue: { generateText } }],
    });
    const service = TestBed.inject(MenuSuggestionAi);
    const expected = await service.suggest(input);
    platform.and.returnValue('android');
    expect(await service.suggest(input)).toEqual(expected);
    expect(expected).toEqual([
      { dishId: 'dish', dishName: 'Đậu đỏ', servings: 1.5, reason: 'Đủ protein' },
    ]);
    expect(generateText.calls.argsFor(1)).toEqual(generateText.calls.argsFor(0));
    const failure = Error('provider unavailable');
    generateText.and.rejectWith(failure);
    await expectAsync(service.suggest(input)).toBeRejectedWith(failure);
    expect(generateText).toHaveBeenCalledTimes(3);
    await expectAsync(service.suggest({ ...input, dishes: [] })).toBeRejectedWithError(
      'MenuSuggestionAi: cannot suggest without dishes.',
    );
    expect(generateText).toHaveBeenCalledTimes(3);
  });
  it('does not access catalog entries past the request limit on the Android bridge', async () => {
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    const dishes = Array<DishListItem>(80).fill(dish);
    Object.defineProperty(dishes, 80, {
      get: () => {
        throw Error('Read outside catalog limit');
      },
    });
    const generateText = jasmine.createSpy('generateText').and.resolveTo({
      suggestions: [{ dish_id: dish.id, servings: 1, reason: 'Thử' }],
    });
    TestBed.configureTestingModule({
      providers: [{ provide: AiGeneration, useValue: { generateText } }],
    });
    expect((await TestBed.inject(MenuSuggestionAi).suggest({ ...input, dishes }))[0].dishId).toBe(
      dish.id,
    );
    expect(generateText).toHaveBeenCalledTimes(1);
  });
  it('preserves JavaScript strings across the provider and Rust, including isolated UTF-16 units', async () => {
    const platform = spyOn(Capacitor, 'getPlatform').and.returnValue('web');
    const item = { ...dish, id: 'id-\udfff', name: 'Đậu\uE000d800-\ud800-🍲' };
    const reason = 'Lý do \ud800 / \uE0000000 / \udfff';
    const generateText = jasmine.createSpy('generateText').and.resolveTo({
      suggestions: [
        { dish_id: 'missing-\ud800', servings: 2, reason: 'bỏ' },
        { dish_id: item.id, servings: 1.5, reason: '  ' + reason + '  ' },
      ],
    });
    TestBed.configureTestingModule({
      providers: [{ provide: AiGeneration, useValue: { generateText } }],
    });
    const service = TestBed.inject(MenuSuggestionAi);
    const request = { ...input, dishes: [item] };
    const original = await service.suggest(request);
    platform.and.returnValue('android');
    expect(await service.suggest(request)).toEqual(original);
    expect(original[0]).toEqual({ dishId: item.id, dishName: item.name, servings: 1.5, reason });
    expect(generateText.calls.argsFor(1)[0]).toBe(generateText.calls.argsFor(0)[0]);
    expect(generateText).toHaveBeenCalledTimes(2);
  });
});
