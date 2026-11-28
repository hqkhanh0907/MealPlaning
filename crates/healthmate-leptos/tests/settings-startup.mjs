import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function settingsStartup({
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
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: await readFile(new URL('./calendar-startup-fixture.js', import.meta.url), 'utf8'),
  });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: await readFile(new URL('./settings-startup-fixture.js', import.meta.url), 'utf8'),
  });
  const url = () => ev('location.pathname + location.search + location.hash');
  const go = (path) => cdp('Page.navigate', { url: origin + path });
  const settings = '[data-rust-startup="settings"]';
  const home = settings + ' [data-standalone-settings=home]';
  const editor = (kind) =>
    settings + ' app-leptos-settings-editor[data-settings-editor=' + kind + ']';
  const proveCold = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    const files = await ev(
      "performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname.split('/').at(-1))",
    );
    assert.deepEqual(
      files.filter((file) => angular.has(file)),
      [],
    );
    assert.equal(await visible('ion-tab-bar'), false);
  };
  const back = async () => {
    await click(settings + ' ion-back-button');
  };
  const calendar = '/tabs/calendar?from=a%2Fb#kept';
  await go(calendar);
  const openSettings = '[data-rust-startup=calendar] ion-header ion-buttons ion-button';
  await click(openSettings);
  await wait(
    () => visible(home + ' ion-title'),
    'Settings opens as a pushed page in the same signed-in document',
  );
  await proveCold();
  assert.equal(await url(), '/settings');
  await textClick(home + ' ion-button', 'Xem thiết bị đăng nhập');
  await wait(
    () => ev("document.body.innerText.includes('Máy tính bảng thử')"),
    'both sessions loaded',
  );
  await textClick(home + ' ion-button', 'Thu hồi');
  await click(home + ' .dialog-btn-cancel');
  assert.equal(
    await ev("settingsDeviceCalls.filter(c=>c.method==='revokeDeviceSession').length"),
    0,
  );
  await textClick(home + ' ion-button', 'Thu hồi');
  await click(home + ' .dialog-btn-danger');
  await wait(
    () => ev("!document.body.innerText.includes('Máy tính bảng thử')"),
    'confirmed device disappeared',
  );
  assert.equal(await ev("document.body.innerText.includes('Máy đang dùng')"), true);
  await textClick(home + ' ion-button', 'Nhập khóa');
  await wait(
    () => ev("document.body.innerText.includes('Đã lưu khóa Groq.')"),
    'credential stored',
  );
  await textClick(home + ' ion-item[button]', 'Gỡ khóa Groq');
  await wait(
    () => ev("document.body.innerText.includes('Đã gỡ khóa Groq.')"),
    'credential removed',
  );
  const calls = await ev('settingsDeviceCalls');
  assert.ok(calls.every((call) => call.bound));
  for (const method of ['listDeviceSessions', 'revokeDeviceSession', 'configure', 'clear']) {
    assert.equal(calls.filter((call) => call.method === method).length, 1);
  }
  report.settingsBoundDeviceActions = true;
  await textClick(home + ' ion-item[button]', 'Thông số cơ thể');
  await wait(() => visible(editor('body') + ' #body-field-height'), 'body editor');
  await back();
  await wait(() => visible(home + ' ion-title'), 'editor returns to Settings');
  assert.equal(await url(), '/settings');
  await back();
  await wait(
    async () => (await url()) === calendar && !(await visible(settings)),
    'Settings returns to the exact Calendar URL',
  );
  assert.equal(await visible(openSettings), true);
  report.settingsKeepsCalendar = true;
  for (const [kind, title] of Object.entries({
    name: 'Họ và tên',
    body: 'Cơ thể',
    goals: 'Mục tiêu',
    activity: 'Vận động và trình độ tập',
  })) {
    const direct = '/settings/' + kind + '?source=direct#form';
    await go(direct);
    await wait(() => visible(editor(kind) + ' ion-title'), 'cold editor ' + kind);
    assert.equal(await url(), direct);
    assert.equal(
      await ev(
        'document.querySelector(' +
          JSON.stringify(editor(kind) + ' ion-title') +
          ').textContent.trim()',
      ),
      title,
    );
    await proveCold();
    await back();
    await wait(() => visible(home + ' ion-title'), 'cold editor falls back to Settings');
  }
  report.settingsDirectEditors = 4;
}
