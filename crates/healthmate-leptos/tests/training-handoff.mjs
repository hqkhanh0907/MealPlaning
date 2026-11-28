import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function prepareTrainingHandoff(cdp) {
  const source = await readFile(new URL('./fitness-startup-fixture.js', import.meta.url), 'utf8');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source });
}

export async function visitPlansAndReturn({ click, ev, visible, wait }, source) {
  await click('[data-testid=tab-fitness]');
  await click('[data-testid=workout-tab-plans]');
  await wait(
    () => ev("location.pathname==='/training/plans' && !!document.querySelector('[ng-version]')"),
    'training plans open in the Ionic outlet',
  );
  const navigation = await ev('history.state.navigationId');
  assert.ok(navigation >= 2, 'the Ionic outlet receives the source before pushing the plan list');
  await ev(`(() => {
    const entered = new WeakSet();
    const record = e => entered.add(e.target);
    document.addEventListener('ionViewDidEnter', record, true);
    window.trainingReturn = {
      ready(selector) {return [...document.querySelectorAll(selector)].some(el =>
        el.getBoundingClientRect().height && !el.closest('.ion-page-hidden,[inert]') &&
        entered.has(el.closest('.ion-page')));},
      close() {document.removeEventListener('ionViewDidEnter', record, true);}
    };
  })()`);
  try {
    await click('[data-testid=workout-back]');
    await wait(
      async () =>
        (await visible(source)) &&
        (await ev('trainingReturn.ready(' + JSON.stringify(source) + ')')),
      'the restored source page completes its Ionic enter transition',
    );
  } finally {
    await ev('trainingReturn.close(); delete window.trainingReturn');
  }
  return navigation;
}
