import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function managementStartup({
  cdp,
  ev,
  visible,
  click,
  wait,
  origin,
  angular,
  report,
}) {
  for (const file of ['./management-startup-fixture.js', './fitness-startup-fixture.js']) {
    const fixture = await readFile(new URL(file, import.meta.url), 'utf8');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: fixture });
  }
  const cold = '[data-rust-startup=management]:not(.ion-page-hidden) ';
  const retained = 'app-retained-management:not(.ion-page-hidden) ';
  const search = '.search-input';
  const expectCold = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    const resources = await ev(
      "performance.getEntriesByType('resource').map(x=>new URL(x.name).pathname.split('/').at(-1))",
    );
    assert.deepEqual(
      resources.filter((x) => angular.has(x)),
      [],
    );
  };
  const go = (route) => cdp('Page.navigate', { url: origin + route });
  const input = (selector, text) =>
    ev(
      `(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      e.value = ${JSON.stringify(text)};
      e.dispatchEvent(new Event('input', {bubbles:true}));
    })()`,
    );
  const includes = (root, text) =>
    ev(
      `document.querySelector(${JSON.stringify(root)})?.innerText.includes(${JSON.stringify(text)})`,
    );
  async function backKeepsOverlays(root, pressBack) {
    await click(root + 'button[aria-label="Tab món ăn"]');
    await wait(()=>visible(root+'button[aria-label="Tuỳ chọn cho Canh đậu đối chiếu"]'),'the dish tab has loaded');
    await wait(()=>visible(root+'button[aria-label="Mở menu tạo món"]'),'the create trigger belongs to dishes');
    await click(root + '.management-create__trigger');
    const scenarios = [
      [root + '.management-create__options', root + '.management-create__trigger'],
      [root + '.options-sheet', root + '.options-sheet__cancel'],
      [root + '[role=alertdialog]', root + '.dialog-btn-cancel'],
    ];
    for (const [index, [overlay, cancel]] of scenarios.entries()) {
      if (index > 0) {
        await click(root + 'button[aria-label="Tuỳ chọn cho Canh đậu đối chiếu"]');
        if (index === 2) await click(root + '.options-sheet__action');
      }
      await wait(() => visible(overlay), 'opened ' + overlay);
      await pressBack();
      assert.equal(await ev('location.pathname'), '/tabs/management');
      assert.ok(await visible(overlay), 'Android Back keeps ' + overlay);
      await click(cancel);
      await wait(async () => !(await visible(overlay)), 'explicitly closed ' + overlay);
    }
    await click(root + 'button[aria-label="Tab nguyên liệu"]');
    await wait(()=>visible(root+'button[aria-label="Mở nguyên liệu Đậu xanh đối chiếu"]'),'ingredient tab restored');
  }
  await go('/tabs/management?catalog=a%2Fb#current');
  await wait(
    () => visible(cold + '[data-standalone-management] .search-input'),
    'cold Rust catalogue',
  );
  await wait(
    () => includes(cold + '.management-shell', 'Đậu xanh đối chiếu'),
    'real catalogue populated',
  );
  assert.equal(
    await ev('location.pathname+location.search+location.hash'),
    '/tabs/management?catalog=a%2Fb#current',
  );
  await expectCold();
  await input(cold + search, 'Đậu xanh');
  await wait(
    () => ev("managementTestCalls.some(c=>c.op==='searchByName' && c.query==='Đậu xanh')"),
    'search sent to existing ingredient repository',
  );
  await wait(
    async () => !(await includes(cold + '.management-shell', 'Gạo đối chiếu')),
    'second ingredient filtered out',
  );
  await click('[data-testid=tab-calendar]');
  await wait(
    () => visible('[data-rust-startup=calendar]:not(.ion-page-hidden) .calendar-swipe-area'),
    'Calendar opens locally',
  );
  await click('[data-testid=tab-management]');
  await wait(() => visible(cold + search), 'catalogue reattached');
  assert.equal(
    await ev(`document.querySelector(${JSON.stringify(cold + search)}).value`),
    'Đậu xanh',
  );
  await click('[data-testid=tab-dashboard]');
  await wait(
    () => visible('[data-rust-startup=dashboard]:not(.ion-page-hidden) .dashboard-hero'),
    'Dashboard opens locally',
  );
  await click('[data-testid=tab-management]');
  await wait(() => visible(cold + search), 'catalogue after Dashboard');
  await expectCold();
  report.managementLocalTabs = true;
  await backKeepsOverlays(cold, () => ev('window.dispatchManagementHardwareBack()'));

  await click('[data-testid=tab-fitness]');
  await wait(() => visible('[data-testid=workout-tab-plans]'), 'training tab bar');
  await click('[data-testid=workout-tab-plans]');
  await wait(
    () => ev("location.pathname==='/training/plans' && !!document.querySelector('[ng-version]')"),
    'the workout plan opens in Ionic',
  );
  await click('[data-testid=workout-back]');
  await wait(
    () => visible(retained + search),
    'Ionic restores the source catalogue before opening an editor',
  );
  assert.equal(
    await ev(`document.querySelector(${JSON.stringify(retained + search)}).value`),
    'Đậu xanh',
  );
  await click(retained + '.management-create__trigger');
  await wait(() => visible('#ingr-field-name'), 'new ingredient editor opened in Angular');
  assert.equal(await ev('location.pathname'), '/tabs/management/ingredient/new');
  assert.equal(await ev("!!document.querySelector('[ng-version]')"), true);
  await input('#ingr-field-name', 'Nguyên liệu chưa lưu');
  await ev('history.back()');
  await wait(() => visible('.dialog-btn-cancel'), 'dirty ingredient editor');
  await click('.dialog-btn-cancel');
  assert.equal(
    await ev("document.querySelector('#ingr-field-name')?.value"),
    'Nguyên liệu chưa lưu',
  );
  assert.equal(await ev('location.pathname'), '/tabs/management/ingredient/new');
  await click('ion-back-button');
  await wait(() => visible('.dialog-btn-danger'), 'confirm leaving ingredient editor');
  await click('.dialog-btn-danger');
  await wait(() => visible(retained + search), 'Ionic returns to the same Rust catalogue');
  assert.equal(
    await ev(`document.querySelector(${JSON.stringify(retained + search)}).value`),
    'Đậu xanh',
  );
  assert.equal(await includes(retained + '.management-shell', 'Gạo đối chiếu'), false);
  assert.ok(await visible(retained + '[data-standalone-management]'));
  report.managementDraftGuardAndReturn = true;
  await backKeepsOverlays(retained, () =>
    ev(`(() => {
    const handlers=[];
    document.dispatchEvent(new CustomEvent('ionBackButton', {detail:{register(priority,handler){handlers.push({priority,handler})}}}));
    handlers.sort((a,b)=>b.priority-a.priority)[0].handler(()=>{});
  })()`),
  );
  report.managementHardwareBack = { cold: 3, retained: 3 };
  await click(retained + 'button[aria-label="Tab món ăn"]');
  await wait(
    () => includes(retained + '.management-shell', 'Canh đậu đối chiếu'),
    'dish list loaded',
  );
  const createGlyph = (name, path) =>
    ev(`(() => {
    const icon=document.querySelector(${JSON.stringify(retained + '.management-create__trigger')}+' ion-icon');
    return icon?.name===${JSON.stringify(name)} && icon.shadowRoot?.querySelector('svg path')?.getAttribute('d')===${JSON.stringify(path)};
  })()`);
  await wait(
    () => createGlyph('add-outline', 'M256 112v288M400 256H112'),
    'collapsed create menu has plus artwork',
  );
  await click(retained + '.management-create__trigger');
  await wait(() => visible(retained + '.management-create__options'), 'dish creation menu');
  await wait(
    () => createGlyph('close-outline', 'M368 368L144 144M368 144L144 368'),
    'opened create menu has close artwork',
  );
  await click(retained + '.management-create__option:last-child');
  await wait(() => visible('#dish-field-name'), 'AI dish editor');
  assert.equal(await ev('location.pathname+location.search'), '/tabs/management/dish/new?mode=ai');
  assert.equal(await ev("!!document.querySelector('[ng-version]')"), true);
  report.managementNativeReads = await ev(
    "managementTestCalls.filter(c=>['list','searchByName','listDishes'].includes(c.op)).map(c=>c.op)",
  );
  await go('/tabs/management/dish/new?mode=ai');
  await wait(() => visible('#dish-field-name'), 'direct editor deep link renders its form');
  assert.equal(await ev('location.pathname+location.search'), '/tabs/management/dish/new?mode=ai');
  await go('/tabs/dashboard');
  await wait(() => visible('[data-rust-startup=dashboard] .dashboard-hero'), 'fresh Dashboard');
  await ev('window.blockNextManagementList=true');
  await click('[data-testid=tab-management]');
  await wait(() => ev("typeof window.finishManagementOpen==='function'"), 'held catalogue read');
  await click('[data-testid=tab-calendar]');
  await wait(
    () => visible('[data-rust-startup=calendar]:not(.ion-page-hidden) .calendar-swipe-area'),
    'switched tab during a catalogue read',
  );
  await ev('window.finishManagementOpen()');
  await expectCold();
  assert.equal(await ev('location.pathname'), '/tabs/calendar');
  assert.equal(await visible(cold + search), false);
  report.managementLateOpen = true;
  await go('/tabs/management');
  await wait(() => visible(cold + search), 'fresh catalogue');
  await input(cold + search, 'Chờ đổi phiên');
  await wait(() => ev("typeof window.finishManagementRead==='function'"), 'pending search');
  await ev("sessionStorage.setItem('dashboardRevoked','yes');window.finishManagementRead()");
  await wait(
    () => visible('[data-rust-startup=account] form'),
    'the expired catalogue returns to sign-in',
  );
  assert.equal(await visible(cold + search), false);
  report.managementEpoch = true;
}
