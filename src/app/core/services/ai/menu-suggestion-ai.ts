import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { loadLeptosModule } from '../../leptos-module';
import { roundSuggestedServings } from '../../models/meal-plan.types';
import { catalogForPrompt } from './prompts/ai-catalog';
import { AiGeneration } from './ai-generation';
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

// Rust strings cannot contain isolated UTF-16 code units. Escape the marker itself for a lossless round trip.
const textEscape = '\uE000';
function serializeForRust(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) =>
    typeof field === 'string'
      ? field.replace(
          /\uE000|[\uD800-\uDFFF]/gu,
          (unit) =>
            textEscape + (unit === textEscape ? textEscape : unit.charCodeAt(0).toString(16)),
        )
      : field,
  );
}

function originalText(text: string): string {
  return text.replace(/\uE000(\uE000|[0-9a-f]{4})/gu, (_match, code: string) =>
    code === textEscape ? textEscape : String.fromCharCode(Number.parseInt(code, 16)),
  );
}

@Injectable({ providedIn: 'root' })
export class MenuSuggestionAi {
  private readonly ai = inject(AiGeneration);

  async suggest(input: MenuSuggestionAiInput): Promise<readonly MenuSuggestion[]> {
    const candidates = catalogForPrompt(input.dishes);
    if (Capacitor.getPlatform() === 'android') {
      const module = await loadLeptosModule().catch(() => null);
      if (
        module &&
        'prepareMenuSuggestion' in module &&
        typeof module.prepareMenuSuggestion === 'function'
      ) {
        const request: MenuRequest = module.prepareMenuSuggestion(
          serializeForRust({ ...input, dishes: candidates }),
        );
        try {
          const response = await this.generate(originalText(request.prompt));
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

    const response = await this.generate(
      buildMenuSuggestionPrompt({ ...input, dishes: candidates }),
    );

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

  private generate(prompt: string): Promise<MenuSuggestionResponse> {
    return this.ai.generateText<MenuSuggestionResponse>(prompt, {
      feature: 'menu_suggestion',
      systemInstruction: MENU_SUGGESTION_SYSTEM_INSTRUCTION,
      schema: menuSuggestionResponseSchema,
      maxOutputTokens: 2048,
      timeoutMs: 30_000,
    });
  }
}
