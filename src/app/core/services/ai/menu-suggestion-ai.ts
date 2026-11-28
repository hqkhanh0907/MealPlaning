import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { loadLeptosModule } from '../../leptos-module';
import { AiGeneration } from './ai-generation';
import {
  calendarMenuOptions,
  requestCalendarMenu,
  type MenuSuggestion,
  type MenuSuggestionAiInput,
} from './calendar-menu-request';
export type { MenuSuggestion, MenuSuggestionAiInput } from './calendar-menu-request';

@Injectable({ providedIn: 'root' })
export class MenuSuggestionAi {
  private readonly ai = inject(AiGeneration);
  suggest(input: MenuSuggestionAiInput): Promise<readonly MenuSuggestion[]> {
    return requestCalendarMenu(
      input,
      (prompt) => this.ai.generateText(prompt, calendarMenuOptions),
      Capacitor.getPlatform() === 'android' ? loadLeptosModule().catch(() => null) : undefined,
    );
  }
}
