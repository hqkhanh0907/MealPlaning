import { loadLeptosModule } from '../../../../core/leptos-module';
import { INGREDIENT_CATEGORIES } from '../../../../core/models/management.constants';
import type { CreateIngredientInput } from '../../../../core/repositories/ingredient.repository';
import {
  dashboardGroqStatus,
  groqGenerationError,
} from '../../../../core/services/ai/dashboard-groq';
import { generateAndroidGroq, groqTextMessages } from '../../../../core/services/ai/groq-platform';
import {
  ingredientLookupResponseSchema,
  type IngredientLookupResponse,
} from '../../../../core/services/ai/prompts/ingredient-lookup.prompt';
import type { ManagementLease } from '../standalone/data';
import { ingredientEditorData, type IngredientData } from './ingredient-data';
import type { Action, View } from './editor-surface';
import {
  mountEditorDocument,
  type EditorSession,
  type EditorHost,
  type EditorPanel,
} from './editor-host';

interface Module {
  openIngredientEditor(json: string): EditorSession;
  mountIngredientEditor(root: HTMLElement, json: string, send: (a: Action) => void): View;
  mountIngredientSheet(
    root: HTMLElement,
    kind: string,
    json: string,
    send: (a: Action) => void,
  ): View;
  mountManagement(root: HTMLElement, kind: string, json: string, send: (a: Action) => void): View;
  managementFoodPrompt(feature: string, name: string): string;
}
interface State {
  form: { category: string; values: readonly (number | null)[] };
  submitted: boolean;
  dirty: boolean;
  overlay: { kind: string };
}
export async function mountIngredientScreen(
  root: HTMLElement,
  id: string | null,
  lease: ManagementLease,
  host: EditorHost,
  data: IngredientData = ingredientEditorData(lease),
  availability = () => dashboardGroqStatus(lease.ownerId),
  generate = generateAndroidGroq<IngredientLookupResponse>,
): Promise<EditorPanel> {
  const wasm = (await loadLeptosModule()) as unknown as Module;
  if (!lease.isCurrent()) throw Error('Catalog account changed.');
  const s = wasm.openIngredientEditor(JSON.stringify({ id, categories: INGREDIENT_CATEGORIES }));
  const newId = crypto.randomUUID();
  const nutrients = (raw: string): string => {
    const state = JSON.parse(raw) as State;
    return JSON.stringify({ ...state.form, submitted: state.submitted });
  };
  return mountEditorDocument(root, lease, host, s, {
    tab: 'ingredients',
    availability,
    mount(root, raw, act) {
      const form = wasm.mountIngredientEditor(root, raw, act);
      const fields = wasm.mountManagement(
        root.querySelector('[data-editor-nutrients]')!,
        'ingredient',
        nutrients(raw),
        act,
      );
      return [form, fields];
    },
    update([form, fields], raw) {
      form.update(raw);
      fields.update(nutrients(raw));
    },
    sheet: (...args) => wasm.mountIngredientSheet(...args),
    async effect(e) {
      switch (e.op) {
        case 'get':
          return await data.get(e.id!);

        case 'list':
          return await data.list();

        case 'usedBy':
          return await data.usedBy(e.id!);

        case 'count':
          return await data.count(e.id!);

        case 'save':
          return await data.save(e.id ?? null, newId, e.value as CreateIngredientInput);

        case 'remove':
          await data.remove(e.id!);
          return null;

        case 'lookup': {
          const { prompt, systemInstruction } = JSON.parse(
            wasm.managementFoodPrompt('ingredient_lookup', String(e.value)),
          ) as { prompt: string; systemInstruction: string };
          try {
            return await generate(
              {
                name: 'ingredient_lookup',
                schema: ingredientLookupResponseSchema,
                messages: groqTextMessages(prompt, systemInstruction),
                timeoutMs: 15000,
              },
              lease,
            );
          } catch (err) {
            throw groqGenerationError(err);
          }
        }
        default:
          throw Error('Unknown ingredient operation.');
      }
    },
  });
}
