import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { prepareTrainingHandoff, visitPlansAndReturn } from './training-handoff.mjs';
const [browserDir, statsFile, reportFile] = process.argv.slice(2);
assert.ok(browserDir && statsFile);
const stats = JSON.parse(await readFile(statsFile, 'utf8'));
const angular = new Set(
  Object.entries(stats.outputs)
    .filter(
      ([, f]) =>
        f.entryPoint === 'src/main.ts' ||
        Object.keys(f.inputs || {}).some((x) => x.includes('node_modules/@angular/core/')),
    )
    .map(([n]) => basename(n)),
);
assert.ok(angular.size >= 2);
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1);
  const name = extname(path) ? path : 'index.html';
  try {
    const bytes = await readFile(join(resolve(browserDir), name));
    res.setHeader(
      'content-type',
      {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.wasm': 'application/wasm',
        '.css': 'text/css',
        '.woff2': 'font/woff2',
      }[extname(name)] || 'application/octet-stream',
    );
    res.end(bytes);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = await mkdtemp(join(tmpdir(), 'healthmate-dashboard-entry-'));
const chrome = spawn(
  process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    'about:blank',
  ],
  { stdio: 'ignore' },
);
let ws,
  seq = 0;
const pending = new Map(),
  errors = [];
const cdp = (method, params = {}) =>
  new Promise((r, j) => {
    const id = ++seq;
    pending.set(id, { r, j });
    ws.send(JSON.stringify({ id, method, params }));
  });
const ev = async (expression) => {
  const x = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (x.exceptionDetails)
    throw Error(x.exceptionDetails.exception?.description || x.exceptionDetails.text);
  return x.result.value;
};
const wait = async (fn, why, ms = 22000) => {
  const end = Date.now() + ms;
  let last = '';
  while (Date.now() < end) {
    try {
      const x = await fn();
      if (x) return x;
    } catch (err) {
      last = err.message;
    }
    await pause(75);
  }
  throw Error(why + ' ' + last);
};
const visible = (selector) =>
  ev(
    '!![...document.querySelectorAll(' +
      JSON.stringify(selector) +
      ')].find(e=>e.getBoundingClientRect().height&&!e.closest(".ion-page-hidden"))',
  );
const click = async (selector) => {
  await wait(() => visible(selector), selector);
  assert.ok(
    await ev(
      '(()=>{const b=[...document.querySelectorAll(' +
        JSON.stringify(selector) +
        ')].find(e=>e.getBoundingClientRect().height&&!e.closest(".ion-page-hidden"));if(b.disabled)return false;b.click();return true;})()',
    ),
  );
};
const textClick = async (selector, label) => {
  await wait(
    () =>
      ev(
        `(()=>{const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>x.getBoundingClientRect().height && !x.closest('.ion-page-hidden') && !x.disabled && (x.innerText||x.textContent||'').includes(${JSON.stringify(label)}));if(!el)return false;el.click();return true;})()`,
      ),
    label,
  );
};
const calls = () => ev('window.dashboardCalls||[]');
const snapshot = () =>
  ev(
    `({url:location.pathname,angular:!!document.querySelector('app-root[ng-version],ion-router-outlet'),cold:!!document.querySelector('[data-rust-startup=dashboard]'),warm:!!document.querySelector('[data-rust-retained=dashboard]'),hero:document.querySelector('.dashboard-hero')?.innerText,draft:document.querySelector('#photo-name-0')?.value,insight:document.querySelector('#ai-insight-title')?.textContent,timeOrigin:performance.timeOrigin,resources:performance.getEntriesByType('resource').map(x=>new URL(x.name).pathname.split('/').at(-1))})`,
  );
const report = {};
try {
  const port = await wait(
    async () =>
      Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]),
    'Chrome',
  );
  const tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(
    (t) => t.type === 'page',
  );
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown')
      errors.push(
        m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text,
      );
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      errors.push(m.params.args.map((a) => a.value || a.description).join(' '));
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.j(Error(m.error.message)) : p.r(m.result);
  });
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 360,
    height: 640,
    mobile: true,
    deviceScaleFactor: 2,
  });
  const fixture = await readFile(
    new URL('./dashboard-startup-fixture.js', import.meta.url),
    'utf8',
  );
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: fixture });
  if (process.argv[5] === 'management-editors') {
    const { managementEditorsStartup } = await import('./management-editors-startup.mjs');
    await managementEditorsStartup({
      cdp,
      ev,
      visible,
      click,
      textClick,
      wait,
      origin,
      angular,
      report,
    });
  } else if (process.argv[5] === 'settings') {
    const { settingsStartup } = await import('./settings-startup.mjs');
    await settingsStartup({ cdp, ev, visible, click, textClick, wait, origin, angular, report });
  } else if (process.argv[5] === 'fitness-plans') {
    const { fitnessPlansStartup } = await import('./fitness-plans-startup.mjs');
    await fitnessPlansStartup({ cdp, ev, visible, click, textClick, wait, origin, angular, report });
  } else if (process.argv[5] === 'fitness-library') {
    const { fitnessLibraryStartup } = await import('./fitness-library-startup.mjs');
    await fitnessLibraryStartup({ cdp, ev, visible, click, wait, origin, angular, report });
  } else if (process.argv[5] === 'fitness-history') {
    const { fitnessHistoryStartup } = await import('./fitness-history-startup.mjs');
    await fitnessHistoryStartup({
      cdp,
      ev,
      visible,
      click,
      textClick,
      wait,
      origin,
      angular,
      report,
    });
  } else if (process.argv[5] === 'fitness') {
    const { fitnessStartup } = await import('./fitness-startup.mjs');
    await fitnessStartup({ cdp, ev, visible, click, textClick, wait, origin, angular, report });
  } else if (process.argv[5] === 'calendar') {
    const { calendarStartup } = await import('./calendar-startup.mjs');
    await calendarStartup({ cdp, ev, visible, click, textClick, wait, origin, angular, report });
  } else if (process.argv[5] === 'management') {
    const { managementStartup } = await import('./management-startup.mjs');
    await managementStartup({ cdp, ev, visible, click, wait, origin, angular, report });
  } else {
    await prepareTrainingHandoff(cdp);
    for (const route of ['/', '/tabs', '/tabs/dashboard']) {
      await cdp('Page.navigate', { url: origin + route });
      await wait(
        () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
        'cold route ' + route,
      );
      const view = await snapshot();
      assert.equal(view.url, '/tabs/dashboard');
      assert.equal(view.angular, false);
      assert.deepEqual(
        view.resources.filter((n) => angular.has(n)),
        [],
      );
      assert.ok(view.hero.includes('200 kcal'));
      report[route] = { cold: true, angularResources: 0 };
    }
    await textClick('button', 'Nhận xét của AI');
    await wait(() => ev("document.body.innerText.includes('Ghi nhận thử')"), 'AI insight');
    await click('button[aria-label="Chụp hoặc chọn ảnh món ăn"]');
    await wait(() => visible('#photo-name-0'), 'photo review');
    await ev(
      "const n=document.querySelector('#photo-name-0');n.value='Món riêng được sửa';n.dispatchEvent(new Event('input',{bubbles:true}));",
    );
    const before = await snapshot();
    await click('ion-header ion-buttons ion-button');
    await wait(
      () => visible('[data-rust-startup=settings] [data-standalone-settings=home]'),
      'first push to Settings',
    );
    assert.equal((await snapshot()).angular, false);
    assert.equal(await ev('history.state.healthmateSettingsParent'), '/tabs/dashboard');
    await ev('history.back()');
    await wait(
      () => visible('[data-rust-startup=dashboard] #photo-name-0'),
      'same-document Back restores the draft',
    );
    const after = await snapshot();
    assert.equal(after.timeOrigin, before.timeOrigin);
    assert.equal(after.draft, 'Món riêng được sửa');
    assert.equal(after.insight, before.insight);
    report.sameDocumentBack = true;
    report.firstAngularNavigation = await visitPlansAndReturn(
      { click, ev, visible, wait },
      '[data-rust-retained=dashboard] #photo-name-0',
    );
    assert.equal((await snapshot()).draft, before.draft);
    await click('[data-testid=tab-calendar]');
    await wait(
      () => visible('app-leptos-calendar .calendar-swipe-area'),
      'mount Calendar before saving the photo',
    );
    await click('[data-testid=tab-dashboard]');
    await wait(
      () => visible('[data-rust-retained=dashboard] #photo-name-0'),
      'draft survives a round trip through Calendar',
    );
    await textClick('.photo-card__actions ion-button', 'Lưu vào nhật ký');
    await wait(
      async () => !(await visible('#photo-name-0')),
      'successful native save closes draft',
    );
    await click('[data-testid=tab-calendar]');
    await wait(
      () =>
        ev(
          "[...document.querySelectorAll('app-leptos-calendar')].some(e=>!e.closest('.ion-page-hidden')&&e.innerText.includes('Món riêng được sửa'))",
        ),
      'previously mounted Calendar refreshes the new saved meal',
    );
    report.cachedCalendarAfterPhoto = true;
    await click('[data-testid=tab-dashboard]');
    await wait(
      () => visible('[data-rust-retained=dashboard] .dashboard-hero'),
      'return after saved photo',
    );
    await click('button.add-today-meal');
    await wait(() => visible('app-leptos-calendar'), 'Calendar requested a particular date');
    await wait(() => visible('.msp-sheet'), 'Calendar consumed the bound add-meal request');
    report.afterCalendarHandoff = {
      url: await ev('location.pathname'),
      states: await ev('Object.keys(history.state||{})'),
    };
    await textClick('.msp-chip', 'Trưa');
    await textClick('button,ion-button', 'Tạo món mới');
    await wait(() => visible('#dish-field-name'), 'Calendar creates a new dish editor');
    assert.ok((await snapshot()).angular);
    await wait(
      () => visible('[data-standalone-recipe] #dish-field-name'),
      'Ionic opens the same Rust editor',
    );
    await ev(
      "const f=document.querySelector('#dish-field-name');f.value='Tên chưa lưu';f.dispatchEvent(new Event('input',{bubbles:true}));",
    );
    await ev('history.back()');
    await wait(
      () => visible('.dialog-btn-cancel'),
      'unsaved dish guard prevents leaving the editor',
    );
    await click('.dialog-btn-cancel');
    await wait(
      () =>
        ev(
          "location.pathname.endsWith('/dish/new') && document.querySelector('#dish-field-name')?.value==='Tên chưa lưu'",
        ),
      'cancel discard preserves the form and URL',
    );
    report.dirtyGuard = true;
    await wait(
      async () =>
        (await calls()).some(
          (c) => c.p === 'MealPlanSeed' && c.m === 'apply' && c.op === 'seedFoodCatalog',
        ),
      'single delayed seed after same-document handoff',
    );
    const lifecycle = await calls();
    assert.equal(
      lifecycle.filter(
        (c) => c.p === 'MealPlanSeed' && c.m === 'apply' && c.op === 'seedFoodCatalog',
      ).length,
      1,
    );
    assert.equal(
      lifecycle.filter(
        (c) => c.p === 'LocalNotifications' && ['requestPermissions', 'schedule'].includes(c.m),
      ).length,
      0,
    );
    report.lifecycle = { seedOnce: true, noPermissionPrompt: true };
    await ev("sessionStorage.setItem('dashboardScenario','pending-photo')");
    await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
    await wait(
      () => visible('[data-photo-resume="saved-fixture"]'),
      'only metadata listed for previous photo',
    );
    assert.ok(!(await calls()).some((c) => c.p === 'MealPlanGroq' && c.m === 'generate'));
    await click('[data-photo-discard="waiting-fixture"]');
    await wait(
      async () => !(await visible('[data-photo-discard="waiting-fixture"]')),
      'discard a waiting metadata item',
    );
    await click('[data-photo-resume="saved-fixture"]');
    await wait(() => visible('#photo-name-0'), 'explicit recovery authorization');
    await ev(
      "const f=document.querySelector('#photo-name-0');f.value='  Bún đã sửa  ';f.dispatchEvent(new Event('input',{bubbles:true}));const g=document.querySelector('#photo-grams-0');g.value='81.25';g.dispatchEvent(new Event('input',{bubbles:true}));const m=document.querySelector('#photo-meal-type');m.value='snack';m.dispatchEvent(new Event('change',{bubbles:true}));",
    );
    await textClick('.photo-card__actions ion-button', 'Lưu vào nhật ký');
    await wait(
      () => ev("document.body.innerText.includes('Khẩu phần vừa sửa vẫn còn để thử lại')"),
      'failed save keeps review',
    );
    assert.equal(await ev("document.querySelector('#photo-name-0').value"), '  Bún đã sửa  ');
    await textClick('.photo-card__actions ion-button', 'Lưu vào nhật ký');
    await wait(async () => !(await visible('#photo-name-0')), 'second native save closes review');
    const photoCalls = (await calls()).filter((x) => x.p === 'MealPlanPhoto');
    assert.ok(photoCalls.some((c) => c.m === 'read' && c.confirm === true));
    const saved = photoCalls.filter((c) => c.m === 'save');
    assert.equal(saved.length, 2);
    assert.ok(
      saved.every(
        (c) =>
          c.meal === 'snack' &&
          c.capture === 'saved-fixture' &&
          c.confirm === false &&
          c.rows[0][0] === 'Bún đã sửa' &&
          c.rows[0][1] === 81.25,
      ),
    );
    report.photoRecovery = { pendingOnly: true, authorizedRead: true, retriedSave: true };
    for (const mode of ['offline', 'read-error']) {
      await ev("sessionStorage.setItem('dashboardScenario'," + JSON.stringify(mode) + ')');
      await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
      if (mode === 'offline')
        await wait(
          () =>
            ev(
              "!!document.querySelector('[data-rust-startup=dashboard]') && document.body.innerText.includes('Cần kết nối mạng')",
            ),
          'signed-in runtime reports offline',
        );
      else
        await wait(
          () => visible('[data-rust-startup=dashboard] .dashboard-error'),
          'failed SQLite can be retried without bootstrap',
        );
      const s = await snapshot();
      assert.equal(s.angular, false);
      assert.deepEqual(
        s.resources.filter((n) => angular.has(n)),
        [],
      );
      report[mode] = true;
    }
    await ev("sessionStorage.removeItem('dashboardScenario')");
    await cdp('Page.navigate', { url: origin + '/settings/body?keep=1' });
    await wait(
      () =>
        ev(
          "location.pathname==='/settings/body'&&location.search==='?keep=1'&&!!document.querySelector('[data-rust-startup=settings] #body-field-height')&&!document.querySelector('[ng-version]')",
        ),
      'direct deep link remains in its shell',
    );
    report.deepLink = true;
    for (const [selector, route, screen] of [
      ['[data-testid=tab-management]', '/tabs/management', 'app-leptos-catalog .management-shell'],
      ['[data-testid=tab-fitness]', '/training/today', '[data-testid=workout-back]'],
      ['ion-header ion-buttons ion-button', '/settings', '[data-standalone-settings=home]'],
      ['a[href="/tabs/calendar"]', '/tabs/calendar', 'app-leptos-calendar .calendar-swipe-area'],
    ]) {
      await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
      await wait(
        () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
        'standalone before ' + route,
      );
      await click(selector);
      await wait(
        () =>
          ev(
            `location.pathname===${JSON.stringify(route)} && !!document.querySelector(${JSON.stringify(screen)})`,
          ),
        'real destination ' + route,
      );
    }
    report.tabsAndSettings = true;
    await ev("sessionStorage.setItem('dashboardScenario','pending-meal')");
    await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
    await wait(() => visible('a.today-primary-action'), 'pending meal action');
    await click('a.today-primary-action');
    await wait(
      () => ev("document.activeElement?.getAttribute('data-planned-dish-action')==='pending-dish'"),
      'Calendar focuses the actual pending dish',
    );
    report.pendingMealFocus = true;
    await ev("sessionStorage.removeItem('dashboardScenario')");
    await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
    await wait(
      () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
      'before historical deep link',
    );
    const old = '/settings/body?q=a%2Fb%20c&flag=x%26y#section-two';
    await ev(
      "history.pushState({navigationId:9,previous:'qa'},''," +
        JSON.stringify(old) +
        ");history.pushState({navigationId:10},'','/tabs/dashboard');history.back()",
    );
    await wait(
      () => visible('[data-rust-startup=settings] #body-field-height'),
      'popstate enters the independent Settings editor',
    );
    const locationAfter = await ev('location.pathname+location.search+location.hash');
    assert.equal(locationAfter, old);
    report.backWithQueryAndFragment = locationAfter;

    await ev("sessionStorage.setItem('dashboardScenario','missing')");
    await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
    await wait(
      () =>
        ev(
          "document.documentElement.dataset.dashboardStartupFallback==='summary-unavailable' && !!document.querySelector('[ng-version]')",
        ),
      'unsupported native summary returns to the compatible shell',
    );
    report.compatibilityFallback = true;
    await ev("sessionStorage.setItem('dashboardScenario','held-insight')");
    await cdp('Page.navigate', { url: origin + '/tabs/dashboard' });
    await wait(
      () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
      'cold route before revocation',
    );
    await textClick('button', 'Nhận xét của AI');
    await wait(() => ev("typeof window.dashboardFinishInsight==='function'"), 'pending provider');
    await ev("sessionStorage.setItem('dashboardRevoked','yes');window.dashboardFinishInsight()");
    await wait(
      () => visible('[data-rust-startup=account] form'),
      'revoked actor leaves the Dashboard',
    );
    assert.equal(await ev("document.body.innerText.includes('Ghi nhận thử')"), false);
    report.revocation = true;
  }
  report.errors = errors;
  assert.deepEqual(errors, [], 'unexpected errors in document handoff or route');
  if (reportFile) await writeFile(reportFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} catch (error) {
  const observed = ws ? await snapshot().catch(() => null) : null;
  if (process.argv[5] === 'calendar' && ws)
    console.error(
      JSON.stringify(
        await ev(
          "({calDebug:window.calDebug,history:history.state,active:document.activeElement?.outerHTML.slice(0,160),targets:[...document.querySelectorAll('[data-planned-dish-action]')].map(e=>[e.getAttribute('data-planned-dish-action'),e.closest('[data-meal]')?.getAttribute('data-meal')]),calendar:document.querySelector('app-leptos-calendar:not(.ion-page-hidden)')?.innerText?.slice(-700),overlays:[...document.querySelectorAll('ion-alert,ion-modal')].map(x=>({text:x.innerText?.slice(-600),shadow:x.shadowRoot?.textContent?.trim().slice(-300),buttons:[...x.querySelectorAll('button')].slice(-6).map(b=>[b.innerText,b.disabled,b.getBoundingClientRect().height])})),operations:(window.calendarPortCalls||[]).slice(-14)})",
        ).catch(() => null),
      ),
    );
  const recent = ws ? (await calls().catch(() => [])).slice(-20) : [];
  console.error(
    JSON.stringify({
      message: error.message,
      state: observed,
      calls: recent,
      errors: errors.slice(-8),
    }),
  );
  process.exitCode = 1;
} finally {
  ws?.close();
  const stopped =
    chrome.exitCode !== null || chrome.signalCode !== null
      ? Promise.resolve()
      : new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await new Promise((r) => server.close(r));
  await stopped;
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
