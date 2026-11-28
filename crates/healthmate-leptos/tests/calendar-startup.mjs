import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { prepareTrainingHandoff, visitPlansAndReturn } from './training-handoff.mjs';
export async function calendarStartup({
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
  const fixture = await readFile(new URL('./calendar-startup-fixture.js', import.meta.url), 'utf8');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: fixture });
  await prepareTrainingHandoff(cdp);
  const navigate = (path) => cdp('Page.navigate', { url: origin + path });
  const names = () =>
    ev(
      "performance.getEntriesByType('resource').map(x=>new URL(x.name).pathname.split('/').at(-1))",
    );
  const cold = '[data-rust-startup=calendar]:not(.ion-page-hidden) ';
  const visibleGlyph = (name) =>
    ev(
      `(() => {
        const icon = document.querySelector(${JSON.stringify(cold)} + 'ion-icon[name="${name}"]');
        return !!icon?.getBoundingClientRect().height &&
          !!icon.shadowRoot?.querySelector('svg path,svg polyline,svg polygon');
      })()`,
    );
  const active = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    assert.deepEqual(
      (await names()).filter((x) => angular.has(x)),
      [],
    );
  };
  await navigate('/tabs/calendar');
  await wait(() => visible(cold + '[data-planned-dish-action=first]'), 'real cold Calendar rows');
  await wait(() => visibleGlyph('chevron-down'), 'cold Calendar date chevron has SVG artwork');
  await active();
  assert.equal(await ev('location.pathname'), '/tabs/calendar');
  report.calendarCold = true;
  await click(cold + '[data-planned-dish-action=first]');
  await wait(() => visible(cold + '[role=alertdialog]'), 'mark confirmation');
  await ev('window.dispatchCalendarHardwareBack()');
  assert.equal(await ev('location.pathname'), '/tabs/calendar');
  assert.ok(
    await visible(cold + '[role=alertdialog]'),
    'hardware Back preserves the custom confirmation',
  );
  await click(cold + '.dialog-btn-cancel');
  assert.equal(await ev("calendarPortCalls.filter(x=>x.op==='markCompleted').length"), 0);
  await click(cold + '[data-planned-dish-action=first]');
  await click(cold + '.dialog-btn-primary');
  await wait(
    () => ev("calendarPortCalls.some(x=>x.op==='markCompleted')"),
    'mark real planned row',
  );
  await wait(() => visible(cold + '[data-planned-dish-action=first]'), 'updated action');
  await click(cold + '[data-planned-dish-action=first]');
  await click(cold + '.dialog-btn-primary');
  await wait(() => ev("calendarPortCalls.some(x=>x.op==='unmarkCompleted')"), 'unmark');
  await click(cold + 'button[aria-label="Tùy chọn cho Phở thử"]');
  await ev('window.dispatchCalendarHardwareBack()');
  assert.ok(
    await visible(cold + '.sheet-action'),
    'hardware Back preserves the custom options menu',
  );
  await textClick('.sheet-action', 'Sửa khẩu phần');
  await wait(() => visible('ion-alert .alert-input'), 'native Ionic alert');
  await ev(
    "document.querySelector('ion-alert .alert-input').value='1.5';document.querySelector('ion-alert .alert-input').dispatchEvent(new Event('input',{bubbles:true}));",
  );
  await textClick('ion-alert button', 'LƯU KHẨU PHẦN');
  await wait(
    () => ev("calendarPortCalls.some(x=>x.op==='editServings'&&x.servings===1.5)"),
    'edit servings',
  );
  await click(cold + 'button[aria-label="Tùy chọn cho Phở thử"]');
  await textClick('.sheet-action', 'Di chuyển');
  await textClick('.msp-chip', 'Tối');
  await wait(() => ev("calendarPortCalls.some(x=>x.op==='movePlannedDish')"), 'moved');
  await click(cold + 'button[aria-label="Tùy chọn cho Phở thử"]');
  await textClick('.sheet-action', 'Xoá');
  await wait(() => visible(cold + '.undo-toast button'), 'undo active');
  await textClick('.undo-toast button', 'Hoàn tác');
  await wait(
    () => ev("calendarPortCalls.some(x=>x.op==='restorePlannedDish')"),
    'restored original receipt',
  );
  report.edits = true;
  const tomorrow = await ev(
    "(()=>{const d=new Date();d.setDate(d.getDate()+1);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');})()",
  );
  const setPicked = () =>
    ev(
      "(()=>{const picker=document.querySelector('app-leptos-calendar:not(.ion-page-hidden) ion-datetime');picker.dispatchEvent(new CustomEvent('ionChange',{detail:{value:" +
        JSON.stringify(tomorrow + 'T00:00:00') +
        '},bubbles:true}));})()',
    );
  await click(cold + '.calendar-date-chip');
  await wait(() => visible('.dp-dialog'), 'local calendar date sheet');
  await setPicked();
  await click('.dp-btn-cancel');
  assert.ok(await visible(cold + '[data-planned-dish-action=first]'));
  await click(cold + 'button[aria-label="Tùy chọn cho Phở thử"]');
  await textClick('.sheet-action', 'Sao chép');
  await wait(() => visible('.dp-dialog'), 'copy to date');
  await setPicked();
  await click('.dp-btn-primary');
  await wait(
    () =>
      ev(
        "calendarPortCalls.some(x=>x.op==='addToDayMeal'&&x.dayId===" +
          JSON.stringify('day-' + tomorrow) +
          ')',
      ),
    'copy writes another date',
  );
  report.copyDate = true;

  await click(cold + '.calendar-view-toggle');
  await wait(() => visible(cold + '.week-view'), 'week');
  for (const name of ['chevron-back', 'chevron-forward']) {
    await wait(() => visibleGlyph(name), 'week navigation has SVG artwork for ' + name);
  }
  await textClick('button', 'Sao chép tuần trước');
  await click(cold + '.dialog-btn-cancel');
  assert.ok(!(await ev("calendarPortCalls.some(x=>x.op==='copyPreviousWeek')")));
  await textClick('button', 'Sao chép tuần trước');
  await click(cold + '.dialog-btn-danger');
  await wait(
    () =>
      ev(
        "calendarPortCalls.some(x=>x.op==='copyPreviousWeek'&&x.from.length===7&&x.to.length===7)",
      ),
    'confirmed whole-week native operation',
  );
  await click(cold + '.calendar-view-toggle');
  await wait(() => visible(cold + '.calendar-swipe-area'), 'day again');
  await click('[data-testid=tab-dashboard]');
  await wait(
    () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
    'Dashboard within Rust',
  );
  await active();
  await click('a.today-primary-action');
  await wait(
    () => ev("document.activeElement?.getAttribute('data-planned-dish-action')==='first'"),
    'same-document handoff and focus',
  );
  await active();
  await click('[data-testid=tab-dashboard]');
  await click('button.add-today-meal');
  await wait(() => visible(cold + '.msp-sheet'), 'same-document add request');
  await textClick('.msp-chip', 'Trưa');
  await wait(() => visible('ion-modal .search-input'), 'real library sheet');
  await click('ion-modal .logging-modal__ai-button');
  await wait(
    () => visible('ion-modal .logging-modal__ai-card'),
    'menu suggestions returned from real feature adapter',
  );
  assert.ok(!(await ev("calendarPortCalls.some(x=>x.op==='replaceDatePlan')")));
  await click('ion-modal button[aria-label="Tăng khẩu phần"]');
  await click('ion-modal .logging-modal__dish');
  await wait(
    () =>
      ev(
        "calendarPortCalls.some(x=>x.op==='addToDayMeal'&&x.mealType==='lunch'&&x.servings===1.5)",
      ),
    'library stores chosen servings',
  );
  await wait(
    async () => !(await visible('ion-modal .search-input')),
    'picker closed after confirmed save',
  );
  await click(cold + '.calendar-ai-cta');
  await wait(
    () => ev("calendarPortCalls.some(x=>x.op==='replaceDatePlan'&&x.items.length>0)"),
    'whole-day AI committed once',
  );
  report.aiBoth = true;
  await click(cold + 'button[aria-label="Thêm món vào Bữa sáng"]');
  await wait(() => visible('ion-modal .search-input'), 'reopened original picker');
  assert.equal(
    await ev(
      "document.querySelector('ion-modal .logging-modal__stepper output').textContent.trim()",
    ),
    '1.5',
  );
  await click('ion-modal .logging-modal__close');
  await wait(async () => !(await visible('ion-modal .search-input')), 'closed the cold library');
  const retained = '[data-rust-retained=calendar] ';
  await visitPlansAndReturn({ click, ev, visible, wait }, retained + '.calendar-swipe-area');
  await click('[data-testid=tab-dashboard]');
  await wait(
    () => visible('[data-rust-retained=dashboard] .dashboard-hero'),
    'retained dashboard before the return to Calendar',
  );
  await click('[data-testid=tab-calendar]');
  await click(retained + 'button[aria-label="Thêm món vào Bữa sáng"]');
  await wait(() => visible('ion-modal .search-input'), 'library in the retained Calendar');

  await ev(
    "const q=document.querySelector('ion-modal .search-input');q.value='ZZZ';q.dispatchEvent(new Event('input',{bubbles:true}));",
  );
  await textClick('ion-modal button', 'Tạo món mới');
  await wait(
    () => visible('[data-standalone-recipe] #dish-field-name'),
    'Ionic opens the shared Rust recipe editor',
  );
  assert.ok(await ev("!!document.querySelector('[ng-version]')"));
  report.calendarHandoff = true;

  await ev(
    "const nameField=document.querySelector('#dish-field-name');nameField.value='Món thử chưa lưu';nameField.dispatchEvent(new Event('input',{bubbles:true}));",
  );
  await ev('history.back()');
  await wait(() => visible('.dialog-btn-cancel'), 'dirty editor guard');
  await click('.dialog-btn-cancel');
  assert.ok(
    await ev(
      "location.pathname.endsWith('/dish/new')&&document.querySelector('#dish-field-name').value==='Món thử chưa lưu'",
    ),
  );
  await ev('history.back()');
  await click('.dialog-btn-danger');
  await wait(
    () =>
      ev(
        "location.pathname==='/tabs/dashboard' && !!document.querySelector('[data-rust-retained=dashboard] .dashboard-hero')",
      ),
    'second Back after cancelled popstate follows the reference history',
  );
  await click('[data-testid=tab-calendar]');
  await wait(
    () => visible('[data-rust-retained=calendar] .calendar-swipe-area'),
    'explicit return to the same Calendar session',
  );
  await click('[data-rust-retained=calendar] ion-header ion-buttons ion-button');
  await wait(() => ev("location.pathname==='/settings'"), 'Settings pushed from Calendar');
  await ev('history.back()');
  await wait(
    () => visible('[data-rust-retained=calendar] .calendar-swipe-area'),
    'Back returns directly to the Calendar source',
  );
  report.dirtyBack = true;
  await click('[data-testid=tab-dashboard]');
  await wait(() => visible('[data-rust-retained=dashboard] .dashboard-hero'), 'retained Dashboard');
  await click('button[aria-label="Chụp hoặc chọn ảnh món ăn"]');
  await wait(() => visible('#photo-name-0'), 'real capture adapter');
  await ev(
    "const editPhoto=document.querySelector('#photo-name-0');editPhoto.value='Ảnh trở về Lịch';editPhoto.dispatchEvent(new Event('input',{bubbles:true}));",
  );
  await textClick('.photo-card__actions ion-button', 'Lưu vào nhật ký');
  await wait(async () => !(await visible('#photo-name-0')), 'photo committed');
  await click('[data-testid=tab-calendar]');
  await wait(
    () =>
      ev(
        "[...document.querySelectorAll('[data-rust-retained=calendar]')].some(e=>!e.closest('.ion-page-hidden')&&e.innerText.includes('Ảnh trở về Lịch'))",
      ),
    'cached Calendar re-reads actual photo meal',
  );
  report.photoInvalidates = true;
  await ev("sessionStorage.setItem('dashboardScenario','offline')");
  await navigate('/tabs/calendar');
  await wait(() => visible(cold + '.calendar-ai-cta'), 'offline cold Calendar');
  await wait(
    () => ev("document.querySelector('.calendar-ai-cta')?.disabled===true"),
    'actual offline action disabled',
  );
  await active();
  report.offline = true;
  await ev("sessionStorage.setItem('dashboardRevoked','yes')");
  await click(cold + '[data-planned-dish-action=first]');
  await click(cold + '.dialog-btn-primary');
  await wait(() => visible('[data-rust-startup=account] form'), 'revocation removes old calendar');
  assert.ok(!(await visible(cold + '[data-planned-dish-action=first]')));
  report.revoked = true;
}
