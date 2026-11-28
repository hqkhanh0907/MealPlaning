import assert from 'node:assert/strict';
import { testOnboardingStartup } from './onboarding-startup.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, extname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const assets = resolve(process.argv[2] || 'www');
const statsFile = process.argv[3] || join(dirname(assets), 'stats.json');
const stats = JSON.parse(await readFile(statsFile, 'utf8'));
const angularChunks = Object.entries(stats.outputs)
  .filter(
    ([, output]) =>
      output.entryPoint === 'src/main.ts' ||
      Object.keys(output.inputs || {}).some((name) => name.includes('node_modules/@angular/core/')),
  )
  .map(([name]) => basename(name));
assert.ok(
  angularChunks.length >= 2,
  'Build with --stats-json to identify the shell and Angular runtime.',
);
const proof = process.env.ACCOUNT_STARTUP_PROOF_DIR;
if (proof) await mkdir(proof, { recursive: true });
const chrome =
  process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'healthmate-standalone-account-'));
const http = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1);
  try {
    const target = extname(path) ? path : 'index.html';
    const bytes = await readFile(join(assets, target));
    res.setHeader(
      'content-type',
      {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.wasm': 'application/wasm',
        '.css': 'text/css',
        '.woff2': 'font/woff2',
      }[extname(target)] || 'application/octet-stream',
    );
    res.end(bytes);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => http.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + http.address().port;
const proc = spawn(
  chrome,
  [
    '--headless=new',
    '--no-first-run',
    '--disable-background-networking',
    '--disable-gpu',
    '--no-default-browser-check',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const wait = async (fn, why, ms = 18000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const x = await fn();
      if (x) return x;
    } catch {}
    await pause(70);
  }
  throw Error(why);
};
let ws,
  id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const go = async (path) => {
  await send('Page.navigate', { url: origin + path });
};
const shim = `(()=>{
 if(!location.href.startsWith('${origin}'))return;
 if(sessionStorage.getItem('fixturePlatform')==='web')return;
 window.androidBridge={};
 const names={MealPlanAccount:['capability','identity','authenticate'],SplashScreen:['hide'],LocalNotifications:['cancel','checkPermissions','schedule'],MealPlanPhoto:['pending','read','discard','save'],CapacitorSQLite:['createConnection','open','isConnection','checkConnectionsConsistency'],App:['addListener','removeListener']};
 const identity={identity:{id:'aaaaaaaaaaaaaaa',username:'qa_user',name:'An QA'},generation:'test-only'};
 const log=(p,m,o)=>{const a=JSON.parse(sessionStorage.getItem('calls')||'[]');a.push({p,m,path:location.pathname,form:!!document.querySelector('main.account'),event:o?.eventName,...(m==='cancel'?{ids:o.notifications.map(n=>n.id)}:{} )});sessionStorage.setItem('calls',JSON.stringify(a));};
 window.Capacitor={PluginHeaders:Object.entries(names).map(([name,m])=>({name,methods:m.map(name=>({name,rtype:'promise'}))})),
 nativePromise:async(p,m,o={})=>{log(p,m,o);
 if(p==='MealPlanAccount'){
 if(m==='capability')return {supported:sessionStorage.getItem('fixturePlatform')!=='old'};
 if(m==='identity')return sessionStorage.getItem('signed')==='yes'?identity:{identity:null};
 if(m==='authenticate'){if(sessionStorage.getItem('submit')==='hold-error'){await new Promise(r=>window.qaReject401=r);return {error:{status:401,code:'bad_login',field:'',message:'QA'}};}
 if(sessionStorage.getItem('submit')==='stale')return {...identity,generation:'stale'};
 if(sessionStorage.getItem('submit')==='success'){sessionStorage.setItem('signed','yes');return identity;}return {error:{status:400,code:'bad_login',field:'',message:'QA'}};}}
 if(p==='LocalNotifications'&&m==='cancel'&&sessionStorage.getItem('hold')==='yes')await new Promise(r=>window.qaRelease=r);
 if(p==='CapacitorSQLite')throw Error('QA: signed-in shell reached SQLite');
 return {};
 },nativeCallback:(p,m,o,cb)=>{log(p,m,o);return 'fixture-listener';}};
})() `;
try {
  const port = await wait(
    async () =>
      Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]),
    'Chrome debugging',
  );
  const tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(
    (t) => t.type === 'page',
  );
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result);
    }
  });
  await send('Page.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 360,
    height: 640,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: shim });
  await go('/settings/goals?origin=sample#anchor');
  await wait(
    () => ev("!!document.querySelector('[data-rust-startup=account] main.account')"),
    'Signed-out Android must mount the Rust form without Angular.',
  );
  await wait(
    () => ev("JSON.parse(sessionStorage.getItem('calls')).some(c=>c.m==='cancel')"),
    'signed-out reminder cancellation',
  );
  const initial = await ev(
    "({path:location.pathname+location.search+location.hash,angular:!!document.querySelector('[ng-version],ion-router-outlet'),title:document.querySelector('#account-title').textContent,calls:JSON.parse(sessionStorage.getItem('calls')),resources:performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname)})",
  );
  assert.equal(initial.path, '/account');
  assert.equal(initial.angular, false);
  assert.equal(initial.title, 'Đăng nhập');
  assert.deepEqual(
    initial.resources.map((p) => basename(p)).filter((n) => angularChunks.includes(n)),
    [],
  );
  assert.ok(
    !initial.calls.some((c) => c.event === 'appRestoredResult' || c.event === 'backButton'),
  );
  await ev('document.fonts.ready.then(()=>true)');
  await pause(350);
  const standalone = (await send('Page.captureScreenshot', { format: 'png' })).data;
  await ev("sessionStorage.setItem('fixturePlatform','old')");
  await go('/account');
  await wait(
    () => ev("!!document.querySelector('app-root[ng-version] app-leptos-account main.account')"),
    'old native plugin uses compatible Angular sign-in',
  );
  await ev('document.fonts.ready.then(()=>true)');
  await pause(350);
  const reference = (await send('Page.captureScreenshot', { format: 'png' })).data;
  if (proof) {
    await writeFile(join(proof, 'standalone.png'), Buffer.from(standalone, 'base64'));
    await writeFile(join(proof, 'angular.png'), Buffer.from(reference, 'base64'));
  }
  assert.equal(standalone === reference, true, 'Visible fresh login differs from Angular route');
  await ev("sessionStorage.removeItem('fixturePlatform');sessionStorage.removeItem('calls')");
  await go('/account?retain=1');
  await wait(
    () => ev("!!document.querySelector('[data-rust-startup=account] form')"),
    'resume standalone test',
  );
  assert.equal(await ev('location.search'), '?retain=1');
  assert.deepEqual(
    initial.calls.find((c) => c.m === 'cancel').ids,
    [101, 102, 103, 104, 151, 152, 153, 154, 155, 156, 157],
  );
  assert.ok(initial.calls.some((c) => c.p === 'SplashScreen' && c.m === 'hide' && c.form));
  assert.ok(
    !initial.calls.some(
      (c) =>
        ['CapacitorSQLite', 'MealPlanPhoto'].includes(c.p) ||
        c.m === 'schedule' ||
        c.m === 'checkPermissions' ||
        c.m === 'backButton',
    ),
  );
  await ev("document.querySelector('.primary').click()");
  await wait(() => ev("document.querySelectorAll('[role=alert]').length===2"), 'field errors');
  await ev("document.querySelector('.secondary').click()");
  await wait(() => ev("!!document.querySelector('#full-name')"), 'register fields');
  await ev("document.querySelector('.secondary').click()");
  await ev(
    "document.querySelector('#username').value='qa_user';document.querySelector('#password').value='synthetic-only';document.querySelector('.primary').click()",
  );
  await wait(
    () => ev("document.body.innerText.includes('Tên đăng nhập hoặc mật khẩu chưa đúng.')"),
    'native rejection',
  );
  await ev(
    "sessionStorage.setItem('submit','hold-error');document.querySelector('.primary').click()",
  );
  await wait(() => ev('typeof window.qaReject401==="function"'), 'native login request pending');
  const cancelBeforeBack = await ev(
    "JSON.parse(sessionStorage.getItem('calls')).filter(x=>x.m==='cancel').length",
  );
  await ev(
    "history.pushState(null,'','/settings');window.dispatchEvent(new PopStateEvent('popstate'));window.qaReject401()",
  );
  await wait(
    () =>
      ev(
        "!!document.querySelector('[data-rust-startup=account] form') && !document.querySelector('.primary').disabled && document.body.innerText.includes('Tên đăng nhập hoặc mật khẩu chưa đúng.')",
      ),
    '401 releases the actual sign-in form after Back',
  );
  assert.equal(
    await ev('location.pathname'),
    '/account',
    'Back during a rejected login must restore the account URL.',
  );
  assert.equal(
    await ev("JSON.parse(sessionStorage.getItem('calls')).filter(x=>x.m==='cancel').length"),
    cancelBeforeBack,
    'Back during login must not cancel reminders',
  );
  await ev("sessionStorage.removeItem('submit')");
  await ev(
    "history.pushState(null,'','/settings');window.dispatchEvent(new PopStateEvent('popstate'))",
  );
  await wait(() => ev("location.pathname==='/account'"), 'guard protected Back target');
  await ev("sessionStorage.setItem('submit','stale');document.querySelector('.primary').click()");
  await wait(
    () => ev("document.body.innerText.includes('Chưa kết nối được. Hãy thử lại sau.')"),
    'changed native binding must not launch the shell',
  );
  assert.equal(await ev("!!document.querySelector('[ng-version]')"), false);
  await ev("sessionStorage.setItem('hold','yes');window.dispatchEvent(new Event('pageshow'))");
  await wait(() => ev('typeof window.qaRelease==="function"'), 'in-flight cancel');
  await ev(
    "sessionStorage.setItem('submit','success');document.querySelector('.primary').click();document.querySelector('.primary').click()",
  );
  await wait(
    () => ev("sessionStorage.getItem('signed')==='yes'"),
    'auth unaffected by in-flight cancellation',
  );
  assert.ok(await ev("!!document.querySelector('[data-rust-startup=account]')"));
  await ev("sessionStorage.removeItem('hold');window.qaRelease()");
  await wait(
    () => ev("JSON.parse(sessionStorage.getItem('calls')).some(c=>c.p==='CapacitorSQLite')"),
    'confirmed sign-in starts current shell',
  );
  const post = await ev(
    "({route:location.pathname,calls:JSON.parse(sessionStorage.getItem('calls')),localStorage:Object.keys(localStorage)})",
  );
  assert.ok(!post.localStorage.some((k) => k.includes('session.v1')));
  await go('/settings/goals?keep=1');
  await wait(
    () =>
      ev(
        "location.pathname==='/settings/goals' && JSON.parse(sessionStorage.getItem('calls')).filter(c=>c.p==='CapacitorSQLite').length>=2",
      ),
    'keep signed-in deep link',
  );
  assert.equal(await ev('location.search'), '?keep=1');
  await ev("sessionStorage.setItem('fixturePlatform','web');sessionStorage.removeItem('signed')");
  await go('/account');
  await wait(
    () => ev("!!document.querySelector('app-root[ng-version] main.account')"),
    'web keeps Angular startup',
  );
  assert.equal(await ev("!!document.querySelector('[data-rust-startup]')"), false);
  await testOnboardingStartup({ ev, go, wait, send, angularChunks });
  console.log(
    JSON.stringify(
      {
        signedOut: initial,
        afterLogin: post,
        angularChunks,
        angularChunksFetchedWhileSignedOut: 0,
        matchingLoginPixels: standalone === reference,
        webUsesAngular: true,
      },
      null,
      2,
    ),
  );
} finally {
  if (ws) ws.close();
  proc.kill('SIGTERM');
  await new Promise((r) => (proc.exitCode !== null ? r() : proc.once('exit', r)));
  await new Promise((r) => http.close(r));
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
