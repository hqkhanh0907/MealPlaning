import type { ManagementLease } from '../standalone/data';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { Database } from '../../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import DishEditPage from '../../dish-edit/dish-edit.page';
import { mountRecipeScreen } from './recipe';
import { recipeEditorData } from './recipe-data';
import { managementEditorRoute } from './entry';

async function until<T>(read: () => T | false | null | undefined, label: string): Promise<T> {
  const end = performance.now() + 3500;
  while (performance.now() < end) {
    const value = read();
    if (value) return value;
    await new Promise<void>((r) => setTimeout(r, 10));
  }
  throw Error('Missing ' + label);
}
function input(root: ParentNode, selector: string, value: string): void {
  const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}
function mountData(db: Database): {
  lease: ManagementLease;
  data: ReturnType<typeof recipeEditorData>;
} {
  const lease = { ownerId: 'aaaaaaaaaaaaaaa', generation: 'forms-A', isCurrent: () => true };
  const missing = async (): Promise<never> => {
    throw { code: 'UNIMPLEMENTED' };
  };
  const data = recipeEditorData(lease, {
    writer: async () => db,
    authority: async () => ({ ...lease, reason: '' }),
    catalogRead: missing,
    catalog: { binding: missing, apply: missing },
  });
  return { lease, data };
}
describe('Independent recipe screen and the original Angular form', () => {
  afterEach(teardownTestDatabase);
  it('plots the same per-serving totals and saves the same ordered recipe links after a real edit', async () => {
    const db = await createTestDatabase();
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES('i','Đậu phụ','Đậu & Hạt',100,10,7,3,1)",
    );
    for (const id of ['original', 'candidate']) {
      await db.execute(
        "INSERT INTO dish(id,name,type,source,servings) VALUES(?, 'Canh thử','ingredient_based','db',2)",
        [id],
      );
      await db.execute(
        "INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight,sort_order) VALUES(?,?,'i',80,0)",
        ['link-' + id, id],
      );
    }
    await TestBed.configureTestingModule({
      imports: [DishEditPage],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: Database, useValue: db },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: convertToParamMap({ id: 'original' }), queryParams: {} },
          },
        },
      ],
    }).compileComponents();
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true),
      component = TestBed.createComponent(DishEditPage);
    component.detectChanges();
    await component.whenStable();
    component.detectChanges();
    const old = component.nativeElement as HTMLElement;
    const next = jasmine.createSpy('navigate').and.resolveTo(true);
    const root = document.createElement('div');
    document.body.append(root);
    const { lease, data } = mountData(db);
    const panel = await mountRecipeScreen(
      root,
      'candidate',
      { aiEntry: false, target: 0 },
      lease,
      { navigate: next, changed: () => undefined },
      data,
      async () => false,
    );
    try {
      await panel.enter();
      for (const [r, go] of [
        [old, nav],
        [root, next],
      ] as const) {
        input(r, '#dish-field-name', '  Canh mới  ');
        input(r, '#dish-field-servings', '4');
        component.detectChanges();
        expect(r.querySelector('.ingredient-item__kcal')?.textContent).toContain('80 kcal');
        r.querySelector<HTMLElement>('.save-button')!.click();
        await until(() => go.calls.count() === 1, 'save');
      }
      const sql = 'SELECT name,servings,source,description,meal_tag FROM dish WHERE id=?';
      expect(await db.getOne(sql, ['candidate'])).toEqual(await db.getOne(sql, ['original']));
      expect(await db.getOne(sql, ['candidate'])).toEqual({
        name: 'Canh mới',
        servings: 4,
        source: 'custom',
        description: null,
        meal_tag: null,
      });
      const links =
        'SELECT ingredient_id,gram_weight,sort_order FROM dish_ingredient WHERE dish_id=? ORDER BY sort_order';
      expect(await db.query(links, ['candidate'])).toEqual(await db.query(links, ['original']));
    } finally {
      await panel.dispose();
      root.remove();
      component.destroy();
    }
  });
  it('keeps AI ingredients and the recipe in distinct commits through real controls', async () => {
    const db = await createTestDatabase();
    const { lease, data } = mountData(db);
    const root = document.createElement('div');
    document.body.append(root);
    const next = jasmine.createSpy().and.resolveTo(true),
      changes = jasmine.createSpy(),
      calls: string[] = [];
    const apply = data.apply.bind(data);
    let began!: () => void, fail!: () => void;
    const arrived = new Promise<void>((r) => (began = r)),
      stopped = new Promise<void>((r) => (fail = r));
    let first = true;
    spyOn(data, 'apply').and.callFake(async (input) => {
      if (first) {
        first = false;
        began();
        await stopped;
        throw Error('DB tạm ngừng');
      }
      return apply(input);
    });
    const panel = await mountRecipeScreen(
      root,
      null,
      { aiEntry: true, target: 1800 },
      lease,
      { navigate: next, changed: changes },
      data,
      async () => true,
      async (request) => {
        calls.push(request.messages[1].content as string);
        return {
          ingredients: [
            {
              name: 'Cà chua',
              gram_weight: 80,
              category: 'Rau củ',
              calories_per_100g: 100,
              carbs_per_100g: 10,
              protein_per_100g: 8,
              fat_per_100g: 2,
              fiber_per_100g: 4,
              confidence: 'high',
            },
          ],
        };
      },
    );
    try {
      await panel.enter();
      expect(root.textContent).toContain('Nhập tên món rồi chọn Điền bằng AI.');
      input(root, '#dish-field-name', 'Canh cà');
      input(root, '#dish-field-servings', '2');
      root.querySelector<HTMLElement>('[data-testid=btn-ask-ai]')!.click();
      const draft = await until(
        () => document.querySelector<HTMLElement>('ion-modal.show-modal .dasf-btn--primary'),
        'AI recipe preview',
      );
      expect(calls.length).toBe(1);
      expect(await db.getOne('SELECT COUNT(*) AS n FROM ingredient')).toEqual({ n: 0 });
      draft.click();
      await arrived;
      const modal = draft.closest('ion-modal')!;
      expect(await modal.dismiss(undefined, 'gesture')).toBeFalse();
      fail();
      await until(() => !draft.hasAttribute('disabled'), 'retry available');
      draft.click();

      await until(
        () => root.querySelector('.ingredient-item__detail')?.textContent?.includes('80 g'),
        'applied ingredient',
      );
      expect(
        await db.getOne("SELECT source,calories FROM ingredient WHERE name='Cà chua'"),
      ).toEqual({ source: 'ai', calories: 100 });
      expect(await db.getOne('SELECT COUNT(*) AS n FROM dish')).toEqual({ n: 0 });
      root.querySelector<HTMLElement>('.save-button')!.click();
      await until(() => next.calls.count() === 1, 'explicit recipe save');
      expect(await db.getOne('SELECT servings,source FROM dish')).toEqual({
        servings: 2,
        source: 'custom',
      });
      expect(await db.getOne('SELECT gram_weight FROM dish_ingredient')).toEqual({
        gram_weight: 80,
      });
      expect(changes.calls.allArgs().map((v) => [v[0], v[2]])).toEqual([
        ['ingredients', 'save'],
        ['dishes', 'save'],
      ]);
    } finally {
      await panel.dispose();
      root.remove();
    }
  });
  it('matches direct route paths, including AI query, without claiming nearby screens', () => {
    expect(managementEditorRoute('/tabs/management/dish/new?mode=ai')).toEqual({
      kind: 'dish',
      id: null,
      aiEntry: true,
    });
    expect(managementEditorRoute('/tabs/management/ingredient/edit/A')).toEqual({
      kind: 'ingredient',
      id: 'A',
      aiEntry: false,
    });
    expect(managementEditorRoute('/tabs/management')).toBeNull();
    expect(managementEditorRoute('/tabs/management/ingredient/new/child')).toBeNull();
  });
});
