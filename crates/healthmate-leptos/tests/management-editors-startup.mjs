import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function managementEditorsStartup({
  cdp,
  ev,
  visible,
  click,
  textClick,
  wait,
  origin,
  angular,
  report,
}) {
  for (const file of [
    './management-startup-fixture.js',
    './management-editors-startup-fixture.js',
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source });
  }
  const go = (path) => cdp('Page.navigate', { url: origin + path });
  const url = () => ev('location.pathname+location.search+location.hash');
  const catalog = '[data-rust-startup=management]:not(.ion-page-hidden) ';
  const ingredient = '[data-standalone-ingredient] ';
  const dish = '[data-standalone-recipe] ';
  const bean = '2cebebed-665b-404a-8e12-3161a12b05e6',
    rid = '31923817-2d8f-4d42-8698-4dc3a96c0be7';
  const form = '/tabs/management/ingredient/edit/' + bean,
    source = '/tabs/management?from=a%2Fb#library';
  const input = (selector, value) =>
    ev(
      `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>x.getBoundingClientRect().height&&!x.closest('.ion-page-hidden,[hidden],[inert]'));e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
  const value = (selector) => ev(`document.querySelector(${JSON.stringify(selector)})?.value`);
  const data = () => ev('readManagementEditorFixture()');
  const row = catalog + 'button[aria-label="Mở nguyên liệu Đậu xanh kiểm thử"]';
  const touchRow = async () => {
    await wait(() => visible(row), 'filtered ingredient available');
    await ev(`document.querySelector(${JSON.stringify(row)}).focus()`);
    await click(row);
    await wait(
      async () => (await visible(ingredient + '#ingr-field-name')) && (await url()) === form,
      'standalone ingredient editor committed',
    );
  };
  const cold = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    const resources = await ev(
      "performance.getEntriesByType('resource').map(x=>new URL(x.name).pathname.split('/').at(-1))",
    );
    assert.deepEqual(
      resources.filter((n) => angular.has(n)),
      [],
    );
  };

  await go(source);
  await wait(() => visible(catalog + '.search-input'), 'real catalogue');
  await input(catalog + '.search-input', 'Đậu xanh');
  await touchRow();
  await wait(
    async () => (await value(ingredient + '#ingr-field-name')) === 'Đậu xanh kiểm thử',
    'editor reads existing ingredient',
  );
  await cold();
  await input(ingredient + '#ingr-field-name', 'Bản nháp chưa lưu');
  await ev('history.back()');
  await wait(
    () => visible(ingredient + '.dialog-btn-cancel'),
    'browser Back opens the dirty guard',
  );
  assert.equal(await url(), form);
  await click(ingredient + '.dialog-btn-cancel');
  assert.equal(await value(ingredient + '#ingr-field-name'), 'Bản nháp chưa lưu');
  assert.equal(await url(), form);
  assert.deepEqual((await data()).writes, []);
  await ev('history.back()');
  await wait(() => visible(ingredient + '.dialog-btn-danger'), 'second Back reopens the guard');
  await click(ingredient + '.dialog-btn-danger');
  await wait(
    async () => (await url()) === source && (await visible(row)),
    'discard returns to the exact catalogue',
  );
  assert.equal(await value(catalog + '.search-input'), 'Đậu xanh');
  await wait(
    () => ev(`document.activeElement===document.querySelector(${JSON.stringify(row)})`),
    'focus restored to source row',
  );
  await cold();
  report.managementEditorDirtyBack = true;

  await touchRow();
  await input(ingredient + '#ingr-field-protein', '9.5');
  await ev("window.dropManagementEditorAck='updateIngredient'");
  await click(ingredient + '.save-button');
  await wait(
    async () => (await data()).writes.filter((x) => x.op === 'updateIngredient').length === 1,
    'SQLite boundary returned a lost acknowledgement',
  );
  await wait(
    () => ev("!document.querySelector('[data-standalone-ingredient] .save-button').disabled"),
    'retry is available',
  );
  assert.equal(await url(), form);
  await click(ingredient + '.save-button');
  await wait(
    async () => (await url()) === '/tabs/management' && (await visible(row)),
    'retry reconciles once and returns',
  );
  let stored = await data();
  assert.equal(stored.ingredients.find((x) => x.id === bean).protein, 9.5);
  assert.equal(stored.writes.filter((x) => x.op === 'updateIngredient').length, 1);
  report.managementEditorIngredientAck = true;

  await go('/tabs/management/ingredient/new');
  await wait(() => visible(ingredient + '#ingr-field-name'), 'cold new ingredient');
  await cold();
  await input(ingredient + '#ingr-field-name', 'Đậu xanh kiểm thử');
  await click(ingredient + '[data-testid=btn-ask-ai]');
  await textClick('ion-alert button', 'CẬP NHẬT CŨ');
  await wait(() => visible('ion-modal .als-btn--primary'), 'real ingredient AI review');
  await click('ion-modal .als-btn--primary');
  await wait(
    async () =>
      (await url()) === '/tabs/management' && !(await visible(ingredient + '#ingr-field-name')),
    'commit the accepted lookup',
  );
  stored = await data();
  assert.equal(stored.ingredients.length, 1);
  assert.equal(stored.ingredients[0].calories, 97);
  assert.equal(stored.ingredients[0].source, 'manual');
  assert.equal(stored.writes.filter((x) => x.op === 'updateIngredient').length, 2);
  assert.deepEqual(stored.ai, ['ingredient_lookup']);

  await go('/tabs/management/ingredient/new');
  await wait(() => visible(ingredient + '#ingr-field-name'), 'new manual ingredient');
  await input(ingredient + '#ingr-field-name', 'Bột kiểm thử');
  await click(ingredient + '#ingr-field-category');
  await textClick('ion-modal [role=option]', 'Khác');
  await wait(async () => !(await visible('ion-modal [role=option]')), 'category picker closed');
  for (const [key, n] of [
    ['calories', '90'],
    ['protein', '2'],
    ['carbs', '20'],
    ['fat', '0'],
    ['fiber', '1'],
  ]) {
    await input(ingredient + '#ingr-field-' + key, n);
  }
  await ev("window.dropManagementEditorAck='insertIngredient'");
  await click(ingredient + '.save-button');
  await wait(
    async () => (await data()).writes.filter((x) => x.op === 'insertIngredient').length === 1,
    'ingredient inserted once despite lost receipt',
  );
  await wait(
    () => ev("!document.querySelector('[data-standalone-ingredient] .save-button').disabled"),
    'insert retry possible',
  );
  await click(ingredient + '.save-button');
  await wait(
    async () =>
      (await url()) === '/tabs/management' && !(await visible(ingredient + '#ingr-field-name')),
    'new ingredient confirmed',
  );
  const manual = (await data()).ingredients.filter((i) => i.name === 'Bột kiểm thử');
  assert.equal(manual.length, 1);
  assert.match(manual[0].id, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i);
  assert.equal(manual[0].source, 'manual');
  assert.equal((await data()).writes.filter((x) => x.op === 'insertIngredient').length, 1);
  report.managementEditorManualInsert = true;

  await go('/tabs/management/dish/edit/' + rid);
  await wait(
    async () =>
      (await visible(dish + '#dish-field-servings')) &&
      (await value(dish + '#dish-field-name')) === 'Canh đậu kiểm thử',
    'cold existing recipe',
  );
  await cold();
  await input(dish + '#dish-field-servings', '4');
  await ev("window.dropManagementEditorAck='updateRecipe'");
  await click(dish + '.save-button');
  await wait(
    async () => (await data()).writes.filter((x) => x.op === 'updateRecipe').length === 1,
    'recipe committed before losing its receipt',
  );
  await wait(
    () => ev("!document.querySelector('[data-standalone-recipe] .save-button').disabled"),
    'recipe ready to reconcile',
  );
  assert.equal(await url(), '/tabs/management/dish/edit/' + rid);
  await click(dish + '.save-button');
  await wait(
    async () => (await url()) === '/tabs/management' && !(await visible(dish + '#dish-field-name')),
    'recipe save',
  );
  assert.equal((await data()).dishes.find((x) => x.id === rid).servings, 4);
  assert.equal((await data()).writes.filter((x) => x.op === 'updateRecipe').length, 1);

  await go('/tabs/management/dish/new?mode=ai');
  await wait(() => visible(dish + '#dish-field-name'), 'direct AI recipe');
  await cold();
  assert.ok(await ev("document.body.innerText.includes('Nhập tên món rồi chọn Điền bằng AI.')"));
  await input(dish + '#dish-field-name', 'Canh cà thử');
  await input(dish + '#dish-field-servings', '2');
  await click(dish + '[data-testid=btn-ask-ai]');
  await wait(() => visible('ion-modal .dasf-btn--primary'), 'actual AI ingredient preview');
  assert.equal((await data()).ingredients.length, 2);
  await ev("window.dropManagementEditorAck='applyRecipeIngredients'");
  await click('ion-modal .dasf-btn--primary');
  await wait(
    async () => (await data()).ingredients.length === 3,
    'AI ingredients committed before losing the apply receipt',
  );
  assert.equal((await data()).dishes.length, 1);
  await wait(
    () => ev("!document.querySelector('ion-modal.show-modal .dasf-btn--primary')?.disabled"),
    'retry available for the AI ingredients',
  );
  await click('ion-modal .dasf-btn--primary');
  await wait(
    () =>
      ev(
        "document.querySelector('[data-standalone-recipe] .ingredient-item__detail')?.textContent.includes('80 g')",
      ),
    'applied grams',
  );
  assert.equal((await data()).dishes.length, 1);
  await click(dish + '.save-button');
  await wait(
    async () => (await url()) === '/tabs/management' && !(await visible(dish + '#dish-field-name')),
    'save AI recipe after review',
  );
  stored = await data();
  assert.equal(stored.applyRequests, 2);
  assert.deepEqual(stored.applyIds[1], stored.applyIds[0]);
  assert.equal(stored.writes.filter((x) => x.op === 'applyRecipeIngredients').length, 1);
  assert.equal(stored.ingredients.filter((x) => x.name === 'Cà chua kiểm thử').length, 1);
  const saved = stored.dishes.find((x) => x.name === 'Canh cà thử');
  assert.equal(saved.servings, 2);
  assert.equal(saved.ingredients[0].gram_weight, 80);
  assert.deepEqual(stored.ai, ['ingredient_lookup', 'dish_autofill']);
  await cold();
  report.managementEditorAiCommits = true;

  await go('/training/plans');
  await wait(
    () => ev("location.pathname==='/training/plans' && !!document.querySelector('[ng-version]')"),
    'independent Ionic entry',
  );
  await click('[data-testid=workout-back]');
  await wait(() => visible('[data-testid=tab-management]'), 'return to application tabs');
  await click('[data-testid=tab-management]');
  await wait(
    () => visible('button[aria-label="Mở nguyên liệu Đậu xanh kiểm thử"]'),
    'Angular catalogue populated',
  );
  await click('button[aria-label="Mở nguyên liệu Đậu xanh kiểm thử"]');
  const warm = 'app-retained-management-editor:not(.ion-page-hidden) ';
  await wait(
    async () => (await visible(warm + '#ingr-field-name')) && (await url()) === form,
    'Angular outlet hosts the real Rust editor',
  );
  const savedName = (await data()).ingredients.find((item) => item.id === bean).name;
  await wait(
    () =>
      ev(
        `document.querySelector(${JSON.stringify(warm + '#ingr-field-name')})?.value === ${JSON.stringify(savedName)}`,
      ),
    'the retained ingredient loads its stored name',
  );
  async function enterPage(selector, navigate) {
    await ev(`(() => {
      const entered = event => {
        if (!event.target.matches(${JSON.stringify(selector)})) return;
        event.target.setAttribute('data-back-test-entered', '');
        document.removeEventListener('ionViewDidEnter', entered, true);
      };
      document.addEventListener('ionViewDidEnter', entered, true);
      ${navigate}
    })()`);
    const page = selector + '[data-back-test-entered]';
    await wait(() => visible(page), 'Ionic entered ' + selector);
    return page + ' ';
  }
  const settings = await enterPage(
    'app-retained-settings',
    `
    history.pushState({}, '', '/settings');
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  `,
  );
  await wait(
    () => visible(settings + '[data-standalone-settings=home]'),
    'Settings above the retained Rust editor',
  );
  const returned = await enterPage('app-retained-management-editor', 'history.back()');
  await wait(
    async () =>
      (await url()) === form &&
      (await visible(returned + '#ingr-field-name')) &&
      (await value(returned + '#ingr-field-name')) === savedName,
    'Settings returns to the same retained ingredient',
  );
  report.managementEditorSettingsReturn = true;
  await input(returned + '#ingr-field-name', 'Giữ trong Ionic');
  await ev('history.back()');
  await wait(() => visible(returned + '.dialog-btn-cancel'), 'external Angular router guard');
  await click(returned + '.dialog-btn-cancel');
  await wait(
    async () =>
      (await url()) === form && (await value(returned + '#ingr-field-name')) === 'Giữ trong Ionic',
    'retained draft and URL after cancellation',
  );
  await click(returned + 'ion-back-button');
  await wait(() => visible(returned + '.dialog-btn-danger'), 'second retained exit');
  await click(returned + '.dialog-btn-danger');
  await wait(
    async () => (await url()) === '/tabs/management' && !(await visible(warm + '#ingr-field-name')),
    'returns once through the retained route',
  );
  assert.equal((await data()).ingredients.find((i) => i.id === bean).name, 'Đậu xanh kiểm thử');
  report.managementEditorIonicGuard = true;
}
