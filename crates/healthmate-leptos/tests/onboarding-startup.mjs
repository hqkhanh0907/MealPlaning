import assert from 'node:assert/strict';
import { basename } from 'node:path';

export async function testOnboardingStartup({ ev, go, wait, send, angularChunks }) {
  const cases = [];
  const fixture = `(() => {
    if (!sessionStorage.getItem('onboardQA')) return;
    const mode = sessionStorage.getItem('onboardQA');
    const actor = { id:'aaaaaaaaaaaaaaa', username:'qa_user',name:'An QA' };
    const generation = 'fixture-one'; const granted=()=>({identity:actor,generation:sessionStorage.getItem('qaGeneration')||generation});
    const bound = {ownerId:actor.id,generation,reason:''};
    const trace = (name) => {
      const list = JSON.parse(sessionStorage.getItem('wizardCalls') || '[]');
      list.push(name); sessionStorage.setItem('wizardCalls', JSON.stringify(list));
    };
    const c = window.Capacitor;
    c.PluginHeaders.push(...Object.entries({
      MealPlanSync:['initializeDatabase','status','syncNow'],
      MealPlanProfile:['binding','apply'],MealPlanSeed:['binding','apply']
    }).map(([name,methods]) => ({name, methods:methods.map(name => ({name,rtype:'promise'}))})));
    Object.defineProperty(navigator,'onLine',{value: mode!=='offline'});
    const original = c.nativePromise.bind(c);
    let restored = false;
    c.nativePromise = async (p,m,o={}) => {
      trace(p+'.'+m+(o.command?'.'+o.command.op:''));
      if(p==='MealPlanAccount'&&m==='identity')return mode==='fresh-login'&&sessionStorage.getItem('signed')!=='yes'?{identity:null}:granted();
      if(p==='MealPlanAccount'&&m==='authenticate'&&mode==='fresh-login'){sessionStorage.setItem('signed','yes');return granted();}
      if(p==='CapacitorSQLite'&&m==='isDBOpen') return {result:false};
      if(p==='MealPlanSync'){
        if(m==='initializeDatabase')return {ownerId:o.ownerId,database:o.database,version:13};
        if(m==='syncNow'){restored=true;if(mode==='offline-error')throw Error('network unavailable');}
        return {status:'idle',remoteRevision:0};
      }
      if(p==='MealPlanProfile'||p==='MealPlanSeed'){
        if(m==='binding')return bound;
        if(p==='MealPlanSeed')return {...bound,value:{ingredients:2,dishes:1}};
        if(mode==='read-error')throw Error('SQLite unavailable');
        if(o.command?.op==='insert'){
          trace('write:'+o.command.data.weight_kg+':'+o.command.data.onboarding_completed);
          if(mode==='stale'){sessionStorage.setItem('qaGeneration','fixture-two');return {...bound,value:{id:'other',onboarding_completed:1}};}
          sessionStorage.setItem('qaRecorded','1');return {...bound,value:{id:'profile',onboarding_completed:1}};
        }
        if(m==='apply')return {...bound,value:sessionStorage.getItem('qaRecorded')==='1'||mode==='existing'||(restored&&mode==='remote')?{id:'profile',onboarding_completed:1}:null};
      }
      return original(p,m,o);
    };
  })()`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fixture });
  for (const mode of [
    'fresh',
    'fresh-login',
    'stale',
    'offline',
    'offline-error',
    'remote',
    'existing',
    'read-error',
  ]) {
    await ev(
      `sessionStorage.setItem('onboardQA','${mode}');sessionStorage.setItem('signed','yes');sessionStorage.removeItem('fixturePlatform');sessionStorage.removeItem('wizardCalls');sessionStorage.removeItem('qaGeneration');sessionStorage.removeItem('qaRecorded');`,
    );
    if (mode === 'fresh-login') await ev("sessionStorage.removeItem('signed')");
    await go('/settings/goals?keep=1');
    if (mode === 'fresh-login') {
      await wait(
        () => ev("!!document.querySelector('[data-rust-startup=account] form')"),
        'signed-out account before onboarding',
      );
      await ev(
        "document.querySelector('#username').value='qa_user';document.querySelector('#password').value='test-only-password';document.querySelector('.primary').click()",
      );
    }
    const wizard = ['fresh', 'fresh-login', 'stale', 'offline', 'offline-error'].includes(mode);
    await wait(
      () =>
        ev(
          wizard
            ? "!!document.querySelector('[data-rust-startup=onboarding] h1')"
            : "!!document.querySelector('app-root[ng-version]') || performance.getEntriesByType('resource').some(x=>" +
                JSON.stringify(angularChunks) +
                ".includes(new URL(x.name).pathname.split('/').pop()))",
        ),
      mode + ' selects the correct Android entry',
      10000,
    );
    const result = await ev(
      "({url:location.pathname+location.search,angular:!!document.querySelector('[ng-version],ion-router-outlet'),calls:JSON.parse(sessionStorage.getItem('wizardCalls')),resources:performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname)})",
    );
    if (wizard) {
      assert.equal(result.url, '/onboarding');
      assert.equal(result.angular, false);
      assert.deepEqual(
        result.resources
          .map((path) => basename(path))
          .filter((name) => angularChunks.includes(name)),
        [],
      );
      assert.ok(!result.calls.some((c) => c.startsWith('MealPlanPhoto.')));
      assert.ok(result.calls.includes('MealPlanSync.initializeDatabase'));
      assert.deepEqual(
        await ev("Object.keys(JSON.parse(localStorage.getItem('mealplan.account.v2'))).sort()"),
        ['id', 'name', 'username'],
      );
      assert.ok(
        result.calls.indexOf('MealPlanSync.initializeDatabase') <
          result.calls.lastIndexOf('MealPlanProfile.apply.get'),
      );
      assert.equal(result.calls.includes('MealPlanSync.syncNow'), mode !== 'offline');
      if (mode === 'fresh')
        await wait(
          () =>
            ev(
              "JSON.parse(sessionStorage.getItem('wizardCalls')).includes('MealPlanSeed.apply.seedFoodCatalog')",
            ),
          'new account seeds after first paint',
        );
      if (mode === 'fresh-login' || mode === 'stale') await exerciseWizard({ ev, wait, mode });
    } else {
      assert.equal(await ev("!!document.querySelector('[data-rust-startup=onboarding]')"), false);
      if (mode === 'existing') assert.ok(!result.calls.includes('MealPlanSync.syncNow'));
      if (mode === 'remote') assert.ok(result.calls.includes('MealPlanSync.syncNow'));
    }
    cases.push({
      mode,
      wizard,
      initialUrl: result.url,
      remoteSync: result.calls.includes('MealPlanSync.syncNow'),
    });
  }
  console.log(JSON.stringify({ onboarding: cases }));
}

async function exerciseWizard({ ev, wait, mode }) {
  const click = async (selector) => {
    await wait(
      () => ev(`!!document.querySelector(${JSON.stringify(selector)})`),
      'control ' + selector,
    );
    await ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  await click('[role=radio]');
  await click('[data-testid=onb-step1-continue]');
  for (const [id, value] of [
    ['height', '170'],
    ['weight', '65'],
    ['birth-date', '1994-03-02'],
  ]) {
    await ev(
      `(()=>{const f=document.querySelector('#field-${id}');f.value='${value}';f.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
  }
  await click('input[value=male]');
  await click('[data-testid=onb-step2-continue]');
  await click('[aria-label="Mức vận động"] [role=radio]');
  await click('[aria-label="Kinh nghiệm tập gym"] [role=radio]');
  await ev("const b=document.querySelector('[data-testid=onb-step3-finish]');b.click();b.click()");
  await wait(
    () => ev("JSON.parse(sessionStorage.getItem('wizardCalls')).includes('write:65:1')"),
    'persist entered profile',
  );
  if (mode === 'stale') {
    await wait(
      () =>
        ev(
          "!document.querySelector('[data-rust-startup=onboarding]:not([hidden]) #field-weight') && location.pathname==='/'",
        ),
      'changed generation clears the old draft and re-evaluates the active session',
    );
  } else {
    await wait(
      () =>
        ev(
          "performance.getEntriesByType('navigation')[0].name.endsWith('/') && !!document.querySelector('app-root')",
        ),
      'confirmed save returns to shell',
    );
  }
  assert.equal(
    await ev(
      "JSON.parse(sessionStorage.getItem('wizardCalls')).filter(n=>n==='MealPlanProfile.apply.insert').length",
    ),
    1,
  );
}
