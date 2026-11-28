import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccountSession } from '../../../../core/account/account-session';
import { Database } from '../../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import { DishStore } from '../../../../core/stores/dish.store';
import routes from '../management.routes';
import { managementData } from './data';
import { createManagementPanel } from './panel';

describe('Management editor handoff and return', () => {
  afterEach(teardownTestDatabase);
  it('enters the routed editors, keeps an unsaved form and refreshes the retained recipe row and counter', async () => {
    const db = await createTestDatabase();
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber) VALUES('handoff-i','Đậu thử','Đậu & Hạt',100,9,13,1,4)",
    );
    await db.execute(
      "INSERT INTO dish(id,name,type,source,servings) VALUES('handoff-d','Canh thử','ingredient_based','custom',2)",
    );
    await db.execute(
      "INSERT INTO dish_ingredient(id,ingredient_id,dish_id,gram_weight,sort_order) VALUES('handoff-link','handoff-i','handoff-d',100,0)",
    );
    const ownerId = 'aaaaaaaaaaaaaaa',
      generation = 'one',
      binding = JSON.stringify([ownerId, generation]);
    await TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideRouter([{ path: 'tabs/management', children: routes }]),
        { provide: Database, useValue: db },
        {
          provide: AccountSession,
          useValue: {
            current: () => ({ id: ownerId }),
            dataBinding: () => binding,
            nativeGeneration: () => generation,
          },
        },
      ],
    }).compileComponents();
    const unavailable = async (): Promise<never> => {
      throw { code: 'UNIMPLEMENTED' };
    };
    const lease = { ownerId, generation, isCurrent: () => true };
    const data = managementData(lease, {
      writer: async () => db,
      authority: async () => ({ ownerId, generation, reason: '' }),
      catalogRead: unavailable,
      catalog: { binding: unavailable, apply: unavailable },
    });
    const remove = data.remove.bind(data);
    const savedWithoutAck = spyOn(data, 'remove').and.callFake(async (tab, id) => {
      await remove(tab, id);
      throw Error('Deleted but response lost');
    });
    const router = TestBed.inject(Router),
      dishes = TestBed.inject(DishStore);
    const panel = await createManagementPanel(
      lease,
      (url) => router.navigateByUrl(url),
      () => undefined,
      data,
    );
    try {
      const harness = await RouterTestingHarness.create('/tabs/management');
      const root = harness.fixture.nativeElement as HTMLElement;
      const control = async (selector: string): Promise<HTMLElement> => {
        const end = performance.now() + 2500;
        while (performance.now() < end) {
          harness.detectChanges();
          const e = root.querySelector<HTMLElement>(selector);
          if (e) return e;
          await new Promise<void>((r) => setTimeout(r, 10));
        }
        throw Error('Missing routed control ' + selector + ' at ' + router.url);
      };
      (await control('[aria-label="Mở nguyên liệu Đậu thử"]')).click();
      const field = (await control('#ingr-field-name')) as HTMLInputElement;
      expect(router.url).toBe('/tabs/management/ingredient/edit/handoff-i');
      field.value = 'Tên chưa lưu';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      harness.detectChanges();
      const blocked = router.navigateByUrl('/tabs/management');
      (await control('app-confirm-dialog .dialog-btn-cancel')).click();
      expect(await blocked).toBeFalse();
      expect(
        (await db.getOne<{ name: string }>("SELECT name FROM ingredient WHERE id='handoff-i'"))
          ?.name,
      ).toBe('Đậu thử');
      const exit = router.navigateByUrl('/tabs/management');
      (await control('app-confirm-dialog .dialog-btn-danger')).click();
      expect(await exit).toBeTrue();
      (await control('[aria-label="Tab món ăn"]')).click();
      (await control('[aria-label="Mở món ăn Canh thử"]')).click();
      const portions = (await control('#dish-field-servings')) as HTMLInputElement;
      expect(router.url).toBe('/tabs/management/dish/edit/handoff-d');
      portions.value = '4';
      portions.dispatchEvent(new Event('input', { bubbles: true }));
      harness.detectChanges();
      (await control('.save-button')).click();
      await control('[aria-label="Mở món ăn Canh thử"]');
      expect(root.querySelector('.dish-calories')?.textContent).toBe('25 kcal/phần');
      expect(dishes.dishChanged()).toBe(1);
      (await control('[aria-label="Tuỳ chọn cho Canh thử"]')).click();
      (await control('.options-sheet__action')).click();
      const confirm = await control('.dialog-btn-danger:not([disabled])');
      confirm.click();
      const reload = await control('button[aria-label="Tải lại danh sách"]');
      expect(await db.getOne("SELECT id FROM dish WHERE id='handoff-d'")).toBeNull();
      expect(dishes.dishes().some((d) => d.id === 'handoff-d')).toBeTrue();
      reload.click();
      await control('.empty-state');
      expect(savedWithoutAck).toHaveBeenCalledTimes(1);
      expect(dishes.dishChanged()).toBe(2);
      expect(dishes.dishes().some((d) => d.id === 'handoff-d')).toBeFalse();
      expect(await db.getOne("SELECT id FROM dish WHERE id='handoff-d'")).toBeNull();
    } finally {
      panel.dispose();
    }
  }, 15000);
});
