import { inject, type Type } from '@angular/core';
import { Router, type CanDeactivateFn, type CanMatchFn, type Routes } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { AccountSession } from '../../../core/account/account-session';
import { loadLeptosModule } from '../../../core/leptos-module';
import { unsavedChangesGuard } from '../../../core/guards/unsaved-changes-guard';
import { standaloneManagementEditorsEnabled } from './editors/document-route';
import type RetainedEditorPage from './editors/retained.page';
import { loadManagement } from './renderer';
import { retainedManagement } from './standalone/resident';

async function list(): Promise<Type<unknown>> {
  if (retainedManagement()) return (await import('./standalone/retained.page')).default;
  try {
    await loadManagement();
  } catch {
    return (await import('../management.page')).default;
  }
  return (await import('./catalog.page')).default;
}
async function ingredient(): Promise<Type<unknown>> {
  try {
    await loadManagement();
  } catch {
    return (await import('../ingredient-edit/ingredient-edit.page')).default;
  }
  return (await import('./ingredient.page')).default;
}
async function dish(): Promise<Type<unknown>> {
  try {
    await loadManagement();
  } catch {
    return (await import('../dish-edit/dish-edit.page')).default;
  }
  return (await import('./dish.page')).default;
}
const reference: Routes = [
  { path: '', pathMatch: 'full', loadComponent: list },
  { path: 'ingredient/new', loadComponent: ingredient, canDeactivate: [unsavedChangesGuard] },
  { path: 'ingredient/edit/:id', loadComponent: ingredient, canDeactivate: [unsavedChangesGuard] },
  { path: 'dish/new', loadComponent: dish, canDeactivate: [unsavedChangesGuard] },
  { path: 'dish/edit/:id', loadComponent: dish, canDeactivate: [unsavedChangesGuard] },
];
const canOpenEditors: CanMatchFn = async () => {
  if (Capacitor.getPlatform() !== 'android') return false;
  if (inject(Router).currentNavigation()?.extras.state?.['managementEditorFallback']) return false;
  const account = inject(AccountSession);
  const binding = account.dataBinding();
  if (!binding || !account.nativeGeneration()) return false;
  const wasm = await loadLeptosModule().catch(() => null);
  return (
    account.dataBinding() === binding &&
    !!wasm &&
    'openIngredientEditor' in wasm &&
    typeof wasm.openIngredientEditor === 'function' &&
    'openRecipeEditor' in wasm &&
    typeof wasm.openRecipeEditor === 'function' &&
    'mountIngredientEditor' in wasm &&
    'mountIngredientSheet' in wasm &&
    'mountRecipeEditor' in wasm &&
    'mountRecipeSheet' in wasm
  );
};
const guardEditor: CanDeactivateFn<RetainedEditorPage> = (page, _route, _state, next) =>
  page.guardEditorNavigation(next.url);
export function managementRoutes(enabled = standaloneManagementEditorsEnabled): Routes {
  if (!enabled) return reference;
  const editors = reference
    .filter((route) => route.path)
    .map((route) => ({
      path: route.path,
      canMatch: [canOpenEditors],
      canDeactivate: [guardEditor],
      runGuardsAndResolvers: 'paramsOrQueryParamsChange' as const,
      loadComponent: () => import('./editors/retained.page'),
    }));
  return [...editors, ...reference];
}
export default managementRoutes();
