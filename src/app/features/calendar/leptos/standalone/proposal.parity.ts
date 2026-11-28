import { TestBed } from '@angular/core/testing';
import { Capacitor } from '@capacitor/core';
import { loadLeptosModule } from '../../../../core/leptos-module';
import type { DishListItem } from '../../../../core/models/management.model';
import { calendarDayProposal, calendarMenuProposal } from './proposal';
import { AiGeneration } from '../../../../core/services/ai/ai-generation';
import { MealPlanAi, MealPlanBudgetError } from '../../../../core/services/ai/meal-plan-ai';
import { MenuSuggestionAi } from '../../../../core/services/ai/menu-suggestion-ai';
import type {
  GroqLease,
  GroqSendOptions,
  NativeGroq,
} from '../../../../core/services/ai/groq-platform';

describe('Android calendar AI through the two hosts', () => {
  const dish: DishListItem = {
    id: 'rice',
    name: 'Cơm',
    description: null,
    type: 'ingredient_based',
    source: 'custom',
    servings: 1,
    image_url: null,
    meal_tag: 'lunch',
    is_favorite: 0,
    created_at: '2026-11-29',
    updated_at: null,
    total_calories: 120,
    total_protein: 10,
    total_carbs: 20,
    total_fat: 4,
    total_fiber: 3,
  };
  const targets = { calories: 1400, protein: 110, carbs: 0, fat: 0, fiber: 0 };
  const logged = { calories: 200, protein: 12, carbs: 8, fat: 2, fiber: 0 };
  const day = {
    date: '2026-11-29',
    dishes: [dish],
    targets,
    logged,
    loggedMeals: ['breakfast'] as const,
  };
  const menu = {
    date: day.date,
    dishes: [dish],
    targets,
    currentTotals: logged,
    mealType: 'lunch' as const,
  };
  const dayItems = {
    items: [{ dish_id: 'rice', meal_type: 'dinner', servings: 1.25, reason: '  Đủ đạm  ' }],
  };
  const menuItems = { suggestions: [{ dish_id: 'rice', servings: 1.26, reason: ' Bữa trưa ' }] };
  const calls: GroqSendOptions[] = [];
  let current: boolean;
  let lease: GroqLease;
  const generate = jasmine.createSpy('Angular AI');
  beforeEach(async () => {
    await loadLeptosModule();
    spyOn(Capacitor, 'getPlatform').and.returnValue('android');
    calls.length = 0;
    generate.calls.reset();
    current = true;
    lease = { ownerId: 'aaaaaaaaaaaaaaa', generation: 'one', isCurrent: () => current };
    TestBed.configureTestingModule({
      providers: [{ provide: AiGeneration, useValue: { generateText: generate } }],
    });
  });
  function transport(value: unknown, status = 200): Pick<NativeGroq, 'generate'> {
    return {
      generate: async (o) => {
        calls.push(o);
        return { status, content: status === 200 ? JSON.stringify(value) : 'not JSON' };
      },
    };
  }
  it('sends the exact same day and meal prompts with distinct settings and projections', async () => {
    generate.and.resolveTo(dayItems);
    const normalDay = await TestBed.inject(MealPlanAi).planDay(day);
    const coldDay = await calendarDayProposal(lease, day, transport(dayItems));
    expect(coldDay).toEqual(normalDay);
    expect(coldDay[0].servings).toBe(1.5);
    generate.and.resolveTo(menuItems);
    const normalMenu = await TestBed.inject(MenuSuggestionAi).suggest(menu);
    const coldMenu = await calendarMenuProposal(lease, menu, transport(menuItems));
    expect(coldMenu).toEqual(normalMenu);
    expect(coldMenu[0].dishName).toBe('Cơm');
    expect(calls.map((r) => r.timeoutMs)).toEqual([45000, 30000]);
    calls.forEach((r, i) => {
      expect(r.ownerId).toBe(lease.ownerId);
      expect(r.generation).toBe(lease.generation);
      const payload = r.payload as {
        max_completion_tokens: number;
        messages: { content: string }[];
        response_format: { json_schema: { name: string } };
      };
      const [prompt, options] = generate.calls.argsFor(i);
      expect(payload.messages[0].content).toBe(options.systemInstruction);
      expect(payload.messages[1].content).toBe(prompt);
      expect(payload.max_completion_tokens).toBe(2048);
      expect(payload.response_format.json_schema.name).toBe(options.feature);
    });
  });
  it('returns without sending on a spent budget and preserves the budget error type', async () => {
    expect(
      await calendarDayProposal(
        lease,
        { ...day, logged: { ...logged, calories: 1400 } },
        transport(dayItems),
      ),
    ).toEqual([]);
    await expectAsync(
      calendarDayProposal(
        lease,
        { ...day, logged: { ...logged, calories: null } },
        transport(dayItems),
      ),
    ).toBeRejectedWithError(MealPlanBudgetError);
    expect(calls).toEqual([]);
    await expectAsync(
      calendarDayProposal(
        lease,
        { ...day, targets: { ...targets, calories: 205 } },
        transport(dayItems),
      ),
    ).toBeRejectedWithError(MealPlanBudgetError);
    expect(calls.length).toBe(1);
  });
  it('reports an HTTP quota error without parsing the body and rejects a superseded result', async () => {
    await expectAsync(calendarDayProposal(lease, day, transport(null, 429))).toBeRejectedWithError(
      /giới hạn yêu cầu/,
    );
    const delayed: Pick<NativeGroq, 'generate'> = {
      generate: async (options) => {
        calls.push(options);
        current = false;
        return { status: 200, content: JSON.stringify(menuItems) };
      },
    };
    await expectAsync(calendarMenuProposal(lease, menu, delayed)).toBeRejectedWithError(
      'Tài khoản đã thay đổi. Hãy thử lại.',
    );
    expect(calls.length).toBe(2);
  });
});
