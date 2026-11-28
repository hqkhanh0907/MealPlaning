import type { ManagementLease } from '../standalone/data';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { Database } from '../../../../core/services/database/database';
import {
  createTestDatabase,
  teardownTestDatabase,
} from '../../../../core/services/database/__test__/create-test-database';
import { IngredientStore } from '../../../../core/stores/ingredient.store';
import { ingredientEditorData } from './ingredient-data';
import { mountIngredientScreen } from './ingredient';
import IngredientEditPage from '../../ingredient-edit/ingredient-edit.page';
import {
  buildIngredientLookupPrompt,
  INGREDIENT_LOOKUP_SYSTEM_INSTRUCTION,
} from '../../../../core/services/ai/prompts/ingredient-lookup.prompt';
import { loadLeptosModule } from '../../../../core/leptos-module';

async function until<T>(test: () => T | null | undefined | false): Promise<T> {
  const end = performance.now() + 3000;
  while (performance.now() < end) {
    const result = test();
    if (result) return result;
    await new Promise<void>((r) => setTimeout(r, 10));
  }
  throw Error('Editor control did not settle.');
}
function field(root: ParentNode, id: string, value: string): void {
  const input = root.querySelector<HTMLInputElement>('#' + id)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function setup(db: Database): {
  lease: ManagementLease;
  data: ReturnType<typeof ingredientEditorData>;
} {
  const lease = { ownerId: 'aaaaaaaaaaaaaaa', generation: 'editor-a', isCurrent: () => true };
  const missing = async (): Promise<never> => {
    throw { code: 'UNIMPLEMENTED' };
  };
  const data = ingredientEditorData(lease, {
    writer: async () => db,
    authority: async () => ({ ...lease, reason: '' }),
    catalogRead: missing,
    catalog: { binding: missing, apply: missing },
  });
  return { lease, data };
}
describe('Independent ingredient screen and the original Angular form', () => {
  afterEach(teardownTestDatabase);
  it('publishes a new ingredient only once after recovering its committed insert', async () => {
    const db = await createTestDatabase(),
      { lease, data } = setup(db);
    const root = document.createElement('div');
    document.body.append(root);
    const changed = jasmine.createSpy('changed'),
      navigate = jasmine.createSpy('navigate').and.resolveTo(true);
    const commit = db.withTransaction.bind(db);
    let lost = false;
    spyOn(db, 'withTransaction').and.callFake(async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await commit(work);
      if (!lost) {
        lost = true;
        throw Error('Mất phản hồi sau khi ghi');
      }
      return result;
    });
    const panel = await mountIngredientScreen(
      root,
      null,
      lease,
      { navigate, changed },
      data,
      async () => false,
    );
    try {
      await panel.enter();
      field(root, 'ingr-field-name', 'Gạo mới');
      root.querySelector<HTMLElement>('#ingr-field-category')!.click();
      const option = await until(() =>
        Array.from(document.querySelectorAll<HTMLElement>('ion-modal [role=option]')).find(
          (e) => e.textContent?.trim() === 'Khác',
        ),
      );
      option.click();
      await until(() => root.querySelector('#ingr-field-category')?.textContent?.includes('Khác'));
      for (const [key, n] of [
        ['calories', '80'],
        ['protein', '2'],
        ['carbs', '15'],
        ['fat', '1'],
        ['fiber', '2'],
      ])
        field(root, 'ingr-field-' + key, n);
      root.querySelector<HTMLElement>('.save-button')!.click();
      await until(() => lost && !root.querySelector<HTMLButtonElement>('.save-button')?.disabled);
      expect(changed).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      root.querySelector<HTMLElement>('.save-button')!.click();
      await until(() => navigate.calls.count() === 1);
      const rows = await db.query<{ id: string; name: string }>('SELECT id,name FROM ingredient');
      expect(rows.length).toBe(1);
      expect(rows[0].name).toBe('Gạo mới');
      expect(changed).toHaveBeenCalledOnceWith('ingredients', rows[0].id, 'save', false);
    } finally {
      await panel.dispose();
      root.remove();
    }
  });
  it('saves the same name, macros, source and destination after cancelling an unsaved exit', async () => {
    const db = await createTestDatabase();
    const original = 'angular-ing',
      candidate = 'rust-ing';
    for (const id of [original, candidate])
      await db.execute(
        "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber,source) VALUES(?, 'Đậu','Đậu & Hạt',85,5,12,1,2,'ai')",
        [id],
      );
    await TestBed.configureTestingModule({
      imports: [IngredientEditPage],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: Database, useValue: db },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: original }) } },
        },
      ],
    }).compileComponents();
    await TestBed.inject(IngredientStore).load();
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(IngredientEditPage),
      old = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    field(old, 'ingr-field-name', '  Đậu nảy mầm  ');
    field(old, 'ingr-field-protein', '7.5');
    fixture.detectChanges();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBeTrue();
    const guard = fixture.componentInstance.confirmDiscardChanges();
    fixture.detectChanges();
    old.querySelector<HTMLButtonElement>('.dialog-btn-cancel')!.click();
    expect(await guard).toBeFalse();
    old.querySelector<HTMLElement>('.save-button')!.click();
    await until(() => nav.calls.count() === 1);
    const { lease, data } = setup(db),
      root = document.createElement('div');
    document.body.append(root);
    const next = jasmine.createSpy('navigation').and.resolveTo(true),
      changed = jasmine.createSpy('changed');
    const panel = await mountIngredientScreen(
      root,
      candidate,
      lease,
      { navigate: next, changed },
      data,
      async () => false,
    );
    try {
      await panel.enter();
      expect(root.querySelector<HTMLInputElement>('#ingr-field-name')!.value).toBe('Đậu');
      field(root, 'ingr-field-name', '  Đậu nảy mầm  ');
      field(root, 'ingr-field-protein', '7.5');
      await panel.back();
      expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain('Bỏ thay đổi?');
      root.querySelector<HTMLElement>('.dialog-btn-cancel')!.click();
      expect(root.querySelector<HTMLInputElement>('#ingr-field-protein')!.value).toBe('7.5');
      root.querySelector<HTMLElement>('.save-button')!.click();
      await until(() => next.calls.count() === 1);
      expect(next).toHaveBeenCalledOnceWith('/tabs/management');
      expect(changed).toHaveBeenCalledOnceWith('ingredients', candidate, 'save', true);
      const sql =
        'SELECT name,category,calories,protein,carbs,fat,fiber,source FROM ingredient WHERE id=?';
      expect(await db.getOne(sql, [candidate])).toEqual(await db.getOne(sql, [original]));
      expect(await db.getOne(sql, [original])).toEqual({
        name: 'Đậu nảy mầm',
        category: 'Đậu & Hạt',
        calories: 85,
        protein: 7.5,
        carbs: 12,
        fat: 1,
        fiber: 2,
        source: 'manual',
      });
    } finally {
      await panel.dispose();
      root.remove();
      fixture.destroy();
    }
  });
  it('retains the legacy ingredient prompt and system instruction for text with template markers', async () => {
    const m = await loadLeptosModule();
    if (!('managementFoodPrompt' in m) || typeof m.managementFoodPrompt !== 'function')
      throw Error('Missing food prompt');
    for (const name of ['  Đậu hũ non  ', '\uFEFF{{name}}\u00A0']) {
      expect(JSON.parse(m.managementFoodPrompt('ingredient_lookup', name))).toEqual({
        prompt: buildIngredientLookupPrompt(name),
        systemInstruction: INGREDIENT_LOOKUP_SYSTEM_INSTRUCTION,
      });
    }
  });
});

describe('Independent ingredient AI confirmation', () => {
  afterEach(teardownTestDatabase);
  it('opens the actual duplicate alert and editable Ionic sheet, then changes only the confirmed row', async () => {
    const db = await createTestDatabase();
    await db.execute(
      "INSERT INTO ingredient(id,name,category,calories,protein,carbs,fat,fiber,source) VALUES('a','Đậu xanh','Đậu & Hạt',85,5,12,1,2,'db')",
    );
    const { lease, data } = setup(db);
    const root = document.createElement('div');
    document.body.append(root);
    const calls: string[] = [],
      changes = jasmine.createSpy('confirmed ingredient changes'),
      nav = jasmine.createSpy().and.resolveTo(true);
    const panel = await mountIngredientScreen(
      root,
      null,
      lease,
      { navigate: nav, changed: changes },
      data,
      async () => true,
      async (req) => {
        calls.push(req.messages[1].content as string);
        return {
          name: ' Đậu   xanh ',
          category: 'dau & hat',
          calories: 80,
          protein: 8,
          carbs: 13,
          fat: 1,
          fiber: 2,
          confidence: 'medium',
        };
      },
    );
    try {
      await panel.enter();
      field(root, 'ingr-field-name', ' ĐẬU   xanh ');
      root.querySelector<HTMLElement>('[data-testid=btn-ask-ai]')!.click();
      const alert = await until(() =>
        document.querySelector<HTMLIonAlertElement>('ion-alert:not(.overlay-hidden)'),
      );
      const update = Array.from(alert.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Cập nhật cũ'),
      );
      expect(update).toBeDefined();
      update!.click();
      const preview = await until(() =>
        document.querySelector<HTMLElement>('ion-modal.show-modal .als-form'),
      );
      expect(calls).toEqual([buildIngredientLookupPrompt('ĐẬU   xanh')]);
      expect(preview.querySelector('#als-category')?.textContent).toContain('Đậu & Hạt');
      expect(preview.querySelector('.als-confidence')?.textContent).toContain('Trung bình');
      expect(await db.getOne("SELECT protein,source FROM ingredient WHERE id='a'")).toEqual({
        protein: 5,
        source: 'db',
      });
      field(preview, 'als-pro', '10');
      preview.querySelector<HTMLButtonElement>('.als-btn--primary')!.click();
      await until(() => nav.calls.count() === 1);
      expect(await db.getOne("SELECT name,protein,source FROM ingredient WHERE id='a'")).toEqual({
        name: 'Đậu xanh',
        protein: 10,
        source: 'manual',
      });
      expect(await db.getOne('SELECT COUNT(*) AS n FROM ingredient')).toEqual({ n: 1 });
      expect(changes).toHaveBeenCalledOnceWith('ingredients', 'a', 'save', true);
    } finally {
      await panel.dispose();
      root.remove();
    }
  });
});
