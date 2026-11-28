import { defineCustomElement as searchbar } from '@ionic/core/components/ion-searchbar';
import { loadLeptosModule } from '../../../../core/leptos-module';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';
import {
  dashboardGroqStatus,
  groqGenerationError,
} from '../../../../core/services/ai/dashboard-groq';
import { generateAndroidGroq, groqTextMessages } from '../../../../core/services/ai/groq-platform';
import {
  dishAutofillResponseSchema,
  type DishAutofillResponse,
} from '../../../../core/services/ai/prompts/dish-autofill.prompt';
import type { ManagementLease } from '../standalone/data';
import {
  mountEditorDocument,
  type EditorHost,
  type EditorPanel,
  type EditorSession,
} from './editor-host';
import type { View, Action } from './editor-surface';
import { recipeEditorData, type Choice, type WriteDraft } from './recipe-data';
type Mount = (root: HTMLElement, json: string, callback: (event: Action) => void) => View;
interface Module {
  openRecipeEditor(json: string): EditorSession;
  mountRecipeEditor: Mount;
  mountRecipeSheet(root: HTMLElement, kind: string, json: string, act: (a: Action) => void): View;
  mountManagement(root: HTMLElement, kind: string, json: string, act: (a: Action) => void): View;
  managementFoodPrompt(feature: string, name: string): string;
}
export async function mountRecipeScreen(
  root: HTMLElement,
  id: string | null,
  options: { aiEntry: boolean; target: number },
  lease: ManagementLease,
  host: EditorHost,
  data = recipeEditorData(lease),
  availability = () => dashboardGroqStatus(lease.ownerId),
  generate = generateAndroidGroq<DishAutofillResponse>,
): Promise<EditorPanel> {
  const wasm = (await loadLeptosModule()) as unknown as Module;
  if (!lease.isCurrent()) throw Error('Catalog account changed.');
  const s = wasm.openRecipeEditor(
    JSON.stringify({ id, categories: INGREDIENT_CATEGORIES, ...options }),
  );
  const newId = crypto.randomUUID();
  searchbar();
  return mountEditorDocument(root, lease, host, s, {
    tab: 'dishes',
    availability,
    mount(frame, raw, act) {
      const view = wasm.mountRecipeEditor(frame, raw, act);
      const name = frame.querySelector<HTMLTextAreaElement>('#dish-field-name')!;
      name.addEventListener('beforeinput', (e) => {
        if (
          !e.isComposing &&
          (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph')
        )
          e.preventDefault();
      });
      name.addEventListener('paste', (e) => {
        const full = e.clipboardData?.getData('text/plain') ?? '';
        const single = full.replace(/[\r\n]/gu, '');
        if (single !== full) {
          e.preventDefault();
          name.setRangeText(single, name.selectionStart, name.selectionEnd, 'end');
          name.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      return [
        view,
        wasm.mountManagement(
          frame.querySelector('[data-editor-nutrition]')!,
          'dishNutrition',
          raw,
          act,
        ),
        wasm.mountManagement(frame.querySelector('[data-editor-items]')!, 'dishItems', raw, act),
      ];
    },
    update(views, raw) {
      for (const view of views) view.update(raw);
    },
    sheet: (...args) => wasm.mountRecipeSheet(...args),
    async effect(e) {
      switch (e.op) {
        case 'get':
          return data.get(e.id!);
        case 'options':
          return data.options();
        case 'findDish':
          return data.findDish(String(e.value));
        case 'count':
          return data.count(e.id!);
        case 'remove':
          await data.remove(e.id!);
          return null;
        case 'save':
          return data.save(e.id ?? null, newId, e.value as WriteDraft);
        case 'apply': {
          const v = await data.apply(e.value as Choice[]);
          if (lease.isCurrent())
            for (const id of v.createdIngredientIds) host.changed('ingredients', id, 'save');
          return v;
        }
        case 'autofill': {
          const { prompt, systemInstruction } = JSON.parse(
            wasm.managementFoodPrompt('dish_autofill', String(e.value)),
          ) as { prompt: string; systemInstruction: string };
          try {
            return await generate(
              {
                name: 'dish_autofill',
                schema: dishAutofillResponseSchema,
                messages: groqTextMessages(prompt, systemInstruction),
                maxOutputTokens: 8192,
                timeoutMs: 60000,
              },
              lease,
            );
          } catch (err) {
            throw groqGenerationError(err);
          }
        }
        default:
          throw Error('Unknown recipe operation.');
      }
    },
  });
}
