import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function historyFixture() {
  const cap = window.Capacitor;
  const original = cap.nativePromise.bind(cap);
  const source = {
    id: 'history-source',
    mode: 'free',
    origin: 'free',
    status: 'completed',
    date: '2026-11-28',
    training_day_name: 'Buổi lịch sử',
    total_volume: 80,
    duration_minutes: 22,
    exercises: [
      {
        id: 'row',
        workout_session_id: 'history-source',
        exercise_id: 'push-up',
        exercise_name: 'Push-up',
        exercise_name_vi: 'Hít đất',
        muscle_group: 'chest',
        category: 'compound',
        sort_order: 0,
        total_volume: 80,
        sets: [
          {
            id: 'set',
            set_number: 1,
            status: 'logged',
            weight_kg: 10,
            reps: 8,
            legacy_unit_unknown: 0,
            duration_seconds: null,
          },
        ],
      },
    ],
  };
  const replays = () => Number(sessionStorage.getItem('historyFixtureReplays') ?? 0);
  const stats = {
    currentWeekVolume: 80,
    previousWeekVolume: 0,
    workoutStreakWeeks: 1,
    weeklyAvgWeightKg: null,
    weightSource: null,
    volumeByMuscle: [],
    strength: [],
  };
  window.historyFixtureCalls = [];
  cap.nativePromise = async (plugin, method, args, ...rest) => {
    if (plugin !== 'MealPlanWorkout' || method !== 'apply')
      return original(plugin, method, args, ...rest);
    const command = args.command;
    let value;
    if (command.op === 'fitnessHistoryList') value = [source];
    else if (command.op === 'fitnessHistoryTrend') value = { stats, weeks: [] };
    else if (command.op === 'getActiveSession')
      value = JSON.parse(sessionStorage.getItem('fitnessTestSession') ?? 'null');
    else if (command.op === 'previewMovements') {
      value = {
        placeId: null,
        placeName: null,
        equipment: null,
        movements: [{ exerciseId: 'push-up' }],
      };
    } else if (command.op === 'replaySession') {
      const id = '5591aa99-9233-431b-ace7-64d9216b556b';
      const active = {
        ...source,
        id,
        source_session_id: source.id,
        date: command.date,
        status: 'active',
        exercises: source.exercises.map((e) => ({
          ...e,
          id: id + ':' + e.id,
          workout_session_id: id,
          total_volume: 0,
          sets: [],
        })),
        total_volume: 0,
        duration_minutes: null,
        started_at: command.now,
        completed_at: null,
      };
      if (command.sourceId !== source.id || replays()) throw Error('Unexpected second replay');
      sessionStorage.setItem('historyFixtureReplays', String(replays() + 1));
      sessionStorage.setItem('fitnessTestSession', JSON.stringify(active));
      value = active.id;
    } else return original(plugin, method, args, ...rest);
    window.historyFixtureCalls.push({
      op: command.op,
      owner: args.ownerId,
      generation: args.generation,
    });
    return { ownerId: args.ownerId, generation: args.generation, reason: '', value };
  };
}

export async function fitnessHistoryStartup({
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
  const { outputs } = JSON.parse(await readFile(process.argv[3], 'utf8'));
  const chunk = Object.keys(outputs).find((key) =>
    outputs[key].entryPoint?.endsWith('fitness/leptos/history-standalone/panel.ts'),
  );
  assert.ok(chunk, 'History must have its own dynamic entry');
  const filename = chunk.split('/').pop();
  const loadedHistory = () =>
    ev(
      "performance.getEntriesByType('resource').filter(r=>new URL(r.name).pathname.split('/').at(-1)===" +
        JSON.stringify(filename) +
        ').length',
    );
  for (const name of ['management-startup-fixture.js', 'fitness-startup-fixture.js']) {
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: await readFile(new URL(name, import.meta.url), 'utf8'),
    });
  }
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + String(historyFixture) + ')()',
  });
  const go = (path) => cdp('Page.navigate', { url: origin + path });
  const history = '[data-rust-startup=fitness-history] ';
  const today = '[data-rust-startup=fitness][data-fitness-route="/training/today"] ';
  const session = '[data-rust-startup=fitness][data-fitness-route="/training/session"] ';
  const opened = async () => {
    await wait(() => visible(history + 'summary'), 'loaded history');
    assert.equal(await ev('location.pathname'), '/training/history');
    assert.ok(
      await ev(
        "historyFixtureCalls.some(x => x.op === 'fitnessHistoryList' && x.owner === 'aaaaaaaaaaaaaaa' && x.generation === 'synthetic-dashboard-1')",
      ),
    );
  };
  const noAngular = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    const names = await ev(
      "performance.getEntriesByType('resource').map(e => new URL(e.name).pathname.split('/').at(-1))",
    );
    assert.deepEqual(
      names.filter((n) => angular.has(n)),
      [],
    );
  };
  for (const [url, suffix] of [
    ['/tabs/fitness/history?test=1#sets', ''],
    ['/training/history?test=1#sets', '?test=1#sets'],
  ]) {
    await go(url);
    await opened();
    await noAngular();
    assert.equal(await ev('location.search+location.hash'), suffix);
    await ev('window.fitnessTestBack()');
    await wait(
      () => visible('[data-rust-startup=dashboard] .dashboard-hero'),
      'cold History Back to Dashboard',
    );
  }
  report.fitnessHistoryCold = true;
  const catalog = '/tabs/management?source=history#catalogue';
  await go(catalog);
  await wait(() => visible('[data-rust-startup=management] .search-input'), 'catalogue source');
  const documentId = await ev('performance.timeOrigin');
  await click('[data-testid=tab-fitness]');
  await wait(() => visible(today + '[data-fit-nav]'), 'Today');
  assert.equal(await loadedHistory(), 0);
  await click(today + '[data-testid=workout-tab-history]');
  await opened();
  assert.equal(await loadedHistory(), 1);
  report.fitnessHistoryLazy = true;
  await click(history + '[data-testid=workout-back]');
  await wait(
    () => ev('location.pathname+location.search+location.hash === ' + JSON.stringify(catalog)),
    'History Back to exact origin',
  );
  assert.equal(await ev('performance.timeOrigin'), documentId);
  await click('[data-testid=tab-fitness]');
  await wait(() => visible(today + '[data-fit-nav]'), 'Today');
  await click(today + '[data-testid=workout-tab-history]');
  await opened();
  await click(history + 'summary');
  await click(history + '[data-testid=replay-workout]');
  await wait(() => visible(history + '[data-testid=start-replay]'), 'source preview');
  await click(history + '[data-testid=start-replay]');
  await wait(() => visible(session + '[data-fit-active]'), 'replayed Session');
  await noAngular();
  const sessionId = await ev('JSON.parse(sessionStorage.fitnessTestSession).id');
  assert.match(sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(
    await ev('JSON.parse(sessionStorage.fitnessTestSession).source_session_id'),
    'history-source',
  );
  assert.equal(await ev('Number(sessionStorage.historyFixtureReplays)'), 1);
  await click(session + '[data-testid=workout-back]');
  await wait(() => visible(today + '[data-testid=resume-workout]'), 'existing Session in Today');
  await click(today + '[data-testid=workout-tab-history]');
  await opened();
  await click(history + 'summary');
  await click(history + '[data-testid=replay-workout]');
  await textClick(history + '.session-replay ion-button', 'Tiếp tục buổi đang tập');
  await wait(() => visible(session + '[data-fit-active]'), 'resumed same Session');
  assert.equal(await ev('JSON.parse(sessionStorage.fitnessTestSession).id'), sessionId);
  assert.equal(await ev('Number(sessionStorage.historyFixtureReplays)'), 1);
  report.fitnessHistoryReplay = true;
  await click(session + '[data-testid=workout-back]');
  await wait(() => visible(today + '[data-fit-nav]'), 'Today');
  await click(today + '[data-testid=workout-tab-history]');
  await opened();
  for (const tab of ['plans', 'exercises']) {
    const source = tab === 'plans' ? history : 'app-workout-tabs ion-tab-bar ';
    await click(source + '[data-testid=workout-tab-' + tab + ']');
    await wait(
      () =>
        ev(
          "!!document.querySelector('[ng-version]') && location.pathname===" +
            JSON.stringify('/training/' + tab),
        ),
      'Ionic ' + tab,
    );
    await click('app-workout-tabs ion-tab-bar [data-testid=workout-tab-history]');
    await wait(
      () => visible('[data-rust-retained=fitness] ' + history + 'summary'),
      'retained History',
    );
    assert.equal(await visible('[data-rust-retained=fitness] [data-history-navigation]'), false);
    assert.equal(
      await ev(
        '[...document.querySelectorAll("ion-tab-bar")].filter(e=>e.getBoundingClientRect().height && !e.closest(".ion-page-hidden,[hidden]")).length',
      ),
      1,
    );
  }
  report.fitnessHistoryRetained = true;
}
