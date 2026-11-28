import { inject, Injectable } from '@angular/core';
import { AccountSession } from '../../../../core/account/account-session';
import { IngredientRepository } from '../../../../core/repositories/ingredient.repository';
import { DishStore } from '../../../../core/stores/dish.store';
import { IngredientStore } from '../../../../core/stores/ingredient.store';

@Injectable({ providedIn: 'root' })
export class RetainedEditorChanges {
  private readonly account = inject(AccountSession);
  private readonly ingredients = inject(IngredientStore);
  private readonly ingredientRows = inject(IngredientRepository);
  private readonly dishes = inject(DishStore);
  private tail: Promise<void> = Promise.resolve();
  private additions?: { binding: string; ids: string[] };

  apply(
    binding: string,
    tab: 'ingredients' | 'dishes',
    id: string,
    op: 'save' | 'remove',
    updated?: boolean,
  ): void {
    const current = (): boolean => this.account.dataBinding() === binding;
    if (!current()) return;
    if (tab === 'ingredients' && op === 'save' && updated === undefined) {
      if (this.additions?.binding === binding) {
        this.additions.ids.push(id);
        return;
      }
      const batch = { binding, ids: [id] };
      this.additions = batch;
      queueMicrotask(() => {
        if (this.additions === batch) this.additions = undefined;
      });
      this.enqueue(async () => {
        if (!current()) return;
        const rows = await this.ingredientRows.findByIds(batch.ids);
        if (current()) this.ingredients.addManyToCache(rows);
      });
      return;
    }
    this.additions = undefined;
    if (tab === 'dishes') this.dishes.dishChanged.update((n) => n + 1);
    else if (updated) this.ingredients.nutritionRevision.update((n) => n + 1);
    this.enqueue(async () => {
      if (!current()) return;
      if (tab === 'ingredients') {
        if (op === 'remove')
          this.ingredients.ingredients.update((rows) => rows.filter((r) => r.id !== id));
        else if (updated) {
          const query = this.ingredients.searchQuery().trim();
          const rows = query
            ? await this.ingredientRows.searchByName(query)
            : await this.ingredientRows.list();
          if (current() && this.ingredients.searchQuery().trim() === query)
            this.ingredients.ingredients.set(rows);
        } else {
          const row = await this.ingredientRows.getById(id);
          if (current() && row) this.ingredients.addManyToCache([row]);
        }
      } else if (op === 'remove')
        this.dishes.dishes.update((rows) => rows.filter((r) => r.id !== id));
      else {
        const row = await this.dishes.fetchById(id);
        if (!current() || !row) return;
        const { ingredients: _links, ...item } = row;
        this.dishes.dishes.update((rows) =>
          rows.some((r) => r.id === id)
            ? rows.map((r) => (r.id === id ? item : r))
            : [item, ...rows],
        );
      }
    });
  }
  private enqueue(work: () => Promise<void>): void {
    this.tail = this.tail
      .then(work)
      .catch((error) => console.warn('[Management] catalogue cache refresh failed.', error));
  }
}
