import type { ManagementLease } from '../standalone/data';
import type { EditorHost, EditorPanel } from './editor-host';
import { mountIngredientScreen } from './ingredient';
import { mountRecipeScreen } from './recipe';
import type { ManagementEditorRoute } from './document-route';
export { managementEditorRoute, standaloneManagementEditorsEnabled } from './document-route';
export async function openManagementEditor(
  root: HTMLElement,
  route: ManagementEditorRoute,
  lease: ManagementLease,
  host: EditorHost,
  profileCalories: number,
): Promise<EditorPanel> {
  const panel =
    route.kind === 'ingredient'
      ? await mountIngredientScreen(root, route.id, lease, host)
      : await mountRecipeScreen(
          root,
          route.id,
          { aiEntry: route.aiEntry, target: profileCalories },
          lease,
          host,
        );
  try {
    await panel.enter();
    return panel;
  } catch (error) {
    await panel.dispose();
    throw error;
  }
}
