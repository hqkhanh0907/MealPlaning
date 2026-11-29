import { originalText, serializeForRust } from '../../leptos-text';
import { roundSuggestedServings } from '../../models/meal-plan.types';
import { catalogForPrompt } from './prompts/ai-catalog';
import {
  MENU_SUGGESTION_SYSTEM_INSTRUCTION,
  buildMenuSuggestionPrompt,
  type BuildMenuSuggestionPromptInput,
  menuSuggestionResponseSchema,
  type MenuSuggestionResponse,
} from './prompts/menu-suggestion.prompt';

export type MenuSuggestionAiInput = BuildMenuSuggestionPromptInput;

export interface MenuSuggestion {
  readonly dishId: string;
  readonly dishName: string;
  readonly servings: number;
  readonly reason: string;
}

interface MenuRequest {
  readonly prompt: string;
  finish(response: string): string;
  free(): void;
}

export const calendarMenuOptions = {
  feature: 'menu_suggestion',
  systemInstruction: MENU_SUGGESTION_SYSTEM_INSTRUCTION,
  schema: menuSuggestionResponseSchema,
  maxOutputTokens: 2048,
  timeoutMs: 30_000,
} as const;
export async function requestCalendarMenu(
  input: MenuSuggestionAiInput,
  generate: (prompt: string) => Promise<MenuSuggestionResponse>,
  modulePromise?: Promise<object | null>,
): Promise<readonly MenuSuggestion[]> {
  const candidates = catalogForPrompt(input.dishes);
  if (modulePromise) {
    const module = await modulePromise;
    if (
      module &&
      'prepareMenuSuggestion' in module &&
      typeof module.prepareMenuSuggestion === 'function'
    ) {
      const request: MenuRequest = module.prepareMenuSuggestion(
        serializeForRust({ ...input, dishes: candidates }),
      );
      try {
        const response = await generate(originalText(request.prompt));
        return JSON.parse(request.finish(serializeForRust(response)), (_key, field: unknown) =>
          typeof field === 'string' ? originalText(field) : field,
        ) as MenuSuggestion[];
      } finally {
        request.free();
      }
    }
  }
  const dishById = new Map(candidates.map((dish) => [dish.id, dish]));
  if (dishById.size === 0) {
    throw new Error('MenuSuggestionAi: cannot suggest without dishes.');
  }

  const response = await generate(buildMenuSuggestionPrompt({ ...input, dishes: candidates }));

  const suggestions = response.suggestions
    .map((item) => {
      const dish = dishById.get(item.dish_id);
      if (!dish) return null;
      return {
        dishId: dish.id,
        dishName: dish.name,
        servings: roundSuggestedServings(item.servings),
        reason: item.reason.trim(),
      } satisfies MenuSuggestion;
    })
    .filter((item): item is MenuSuggestion => item !== null);

  if (suggestions.length === 0) {
    throw new Error('MenuSuggestionAi: AI returned no usable dish IDs.');
  }
  return suggestions;
}
