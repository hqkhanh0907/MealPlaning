import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { Database } from '../../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import ManagementPage from '../../management.page';
import { createManagementPanel } from './panel';
import { managementData } from './data';

function shown(root: ParentNode, selector: string): HTMLElement {
  const n = root.querySelector<HTMLElement>(selector);
  if (!n) throw Error('Missing ' + selector);
  return n;
}
async function until(test: () => boolean): Promise<void> {
  const end = performance.now() + 2500;
  while (!test()) {
    if (performance.now() > end) throw Error('Management state did not settle.');
    await new Promise<void>((r) => setTimeout(r, 10));
  }
}
describe('Management Angular and standalone catalogue', () => {
  afterEach(teardownTestDatabase);
  it('uses the same real references, labels, editor routes and recipe after returning from edit', async () => {
    const db = await createTestDatabase();
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES ('i','Đậu xanh','Đậu & Hạt',100,9,12,1,4),('free','Quả trống','Trái cây',53,1,13,0,2)",
    );
    await db.execute(
      "INSERT INTO dish(id,name,type,source,servings) VALUES('d','Canh đậu','ingredient_based','custom',2)",
    );
    await db.execute(
      "INSERT INTO dish_ingredient(id,dish_id,ingredient_id,gram_weight,sort_order) VALUES('link','d','i',100,0)",
    );
    await TestBed.configureTestingModule({
      imports: [ManagementPage],
      providers: [provideRouter([]), provideHttpClient(), { provide: Database, useValue: db }],
    }).compileComponents();
    const old = TestBed.createComponent(ManagementPage);
    old.detectChanges();
    await old.whenStable();
    old.detectChanges();
    const native = managementData(
      { ownerId: 'aaaaaaaaaaaaaaa', generation: 'one', isCurrent: () => true },
      {
        authority: async () => ({ ownerId: 'aaaaaaaaaaaaaaa', generation: 'one', reason: '' }),
        catalogRead: async () => {
          throw { code: 'UNIMPLEMENTED' };
        },
        catalog: {
          binding: async () => {
            throw { code: 'UNIMPLEMENTED' };
          },
          apply: async () => {
            throw Error('Native write after unavailability');
          },
        },
        writer: async () => db,
      },
    );
    const paths: string[] = [],
      changes: string[] = [];
    const root = document.createElement('div');
    document.body.append(root);
    const panel = await createManagementPanel(
      { ownerId: 'aaaaaaaaaaaaaaa', generation: 'one', isCurrent: () => true },
      async (url) => {
        paths.push(url);
        return true;
      },
      (kind) => changes.push(kind),
      native,
    );
    const original = old.componentInstance;
    try {
      panel.attach(root);
      await panel.enter();
      const names = (el: ParentNode): (string | null)[] =>
        [...el.querySelectorAll('.item-card h3')].map((n) => n.textContent);
      expect(names(root)).toEqual(names(old.nativeElement));
      shown(root, '[aria-label="Tuỳ chọn cho Đậu xanh"]').click();
      await until(() => !!root.querySelector('.options-sheet'));
      shown(root, '.options-sheet__action').click();
      await until(
        () => root.querySelector('.dialog-btn-primary')?.textContent?.trim() === 'Xem món',
      );
      await original.openIngredientDeleteDialog('i', 'Đậu xanh');
      old.detectChanges();
      expect(shown(root, '[role=alertdialog]').textContent?.replace(/\s+/g, ' ').trim()).toEqual(
        shown(old.nativeElement, '[role=alertdialog]').textContent?.replace(/\s+/g, ' ').trim(),
      );
      shown(root, '.dialog-btn-primary').click();
      await original.confirmIngredientDelete();
      await old.whenStable();
      old.detectChanges();
      await until(() => !!root.querySelector('[aria-label="Mở món ăn Canh đậu"]'));
      expect(names(root)).toEqual(names(old.nativeElement));
      expect(shown(root, '.dish-calories').textContent).toBe(
        shown(old.nativeElement, '.dish-calories').textContent,
      );
      shown(root, '[aria-label="Mở món ăn Canh đậu"]').click();
      await until(() => paths.length === 1);
      expect(paths).toEqual(['/tabs/management/dish/edit/d']);
      panel.detach();
      await db.execute("UPDATE dish SET servings=4,name='Canh sau sửa' WHERE id='d'");
      panel.attach(root);
      await panel.enter();
      expect(shown(root, '.item-card h3').textContent).toBe('Canh sau sửa');
      expect(shown(root, '.dish-calories').textContent).toContain('25');
      shown(root, '[aria-label="Tab nguyên liệu"]').click();
      await until(() => !!root.querySelector('[aria-label="Tuỳ chọn cho Quả trống"]'));
      shown(root, '[aria-label="Tuỳ chọn cho Quả trống"]').click();
      await until(() => !!root.querySelector('.options-sheet'));
      expect(panel.back()).toBeTrue();
      expect(root.querySelector('.options-sheet')).not.toBeNull();
      shown(root, '.options-sheet__cancel').click();
      await until(() => !root.querySelector('.options-sheet'));
      expect(await db.getOne<{ id: string }>("SELECT id FROM ingredient WHERE id='free'")).toEqual({
        id: 'free',
      });
      shown(root, '[aria-label="Tuỳ chọn cho Quả trống"]').click();
      await until(() => !!root.querySelector('.options-sheet'));
      shown(root, '.options-sheet__action').click();
      await until(
        () => root.querySelector<HTMLButtonElement>('.dialog-btn-danger')?.disabled === false,
      );
      shown(root, '.dialog-btn-danger').click();
      await until(
        () =>
          !root.querySelector('.dialog') &&
          !root.querySelector('[aria-label="Tuỳ chọn cho Quả trống"]'),
      );
      expect(await db.getOne("SELECT id FROM ingredient WHERE id='free'")).toBeNull();
      expect(changes).toEqual(['ingredients']);
    } finally {
      panel.dispose();
      root.remove();
      old.destroy();
    }
  });
  it('allows retry after a temporary session read failure but closes for a confirmed account change', async () => {
    const ownerId = 'aaaaaaaaaaaaaaa',
      generation = 'one';
    let unavailable = false,
      signedIn = true;
    const reset = jasmine.createSpy('reset');
    const data = {
      list: async () => {
        if (unavailable) throw { code: 'profile_session_required' };
        return [];
      },
      count: async () => 0,
      exists: async () => false,
      remove: async () => undefined,
    };
    const panel = await createManagementPanel(
      {
        ownerId,
        generation,
        isCurrent: () => true,
        expire: reset,
        identity: async () =>
          signedIn
            ? { identity: { id: ownerId, username: 'an', name: 'An' }, generation }
            : { identity: null },
      },
      async () => true,
      () => undefined,
      data,
    );
    const root = document.createElement('div');
    document.body.append(root);
    try {
      panel.attach(root);
      await panel.enter();
      unavailable = true;
      await panel.invalidate();
      expect(reset).not.toHaveBeenCalled();
      expect(root.querySelector('.management-error')).not.toBeNull();
      unavailable = false;
      await panel.invalidate();
      expect(root.querySelector('.management-error')).toBeNull();
      unavailable = true;
      signedIn = false;
      await panel.invalidate();
      expect(reset).toHaveBeenCalledTimes(1);
      expect(root.childElementCount).toBe(0);
    } finally {
      panel.dispose();
      root.remove();
    }
  });
});
