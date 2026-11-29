import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('tsx/cjs');
const { recommendWorkout } = require('../../../src/app/core/models/workout-plan-recommendation.ts');

function fixture(draft) {
  const cap = window.Capacitor,
    original = cap.nativePromise.bind(cap);
  const location = {
    id: 'b4e9c054-0537-43af-8985-2a8f71e1fbbf',
    name: 'Nhà',
    equipment: ['hex-dumbbell'],
  };
  let schedule = { weekdays: [1, 4], minutes: 35 };
  const rows = [...new Set(draft.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)))].map(
    (id) => ({
      id,
      name: id,
      name_vi: null,
      category: 'compound',
      muscle_group: 'chest',
      equipment: 'dumbbell',
      instructions: '',
      source: 'db',
      created_at: '2026-11-29',
    }),
  );
  const build = (id, name, days, source = 'preset') => ({
    id,
    name,
    days: days.map((d, i) => ({
      id: id + '-day-' + d.dayOfWeek,
      day_of_week: d.dayOfWeek,
      name: d.name,
      is_rest_day: +d.isRestDay,
      training_plan_id: id,
      sort_order: i,
      exercises: d.exercises.map((e, j) => ({
        id: id + '-' + i + '-' + j,
        exercise_id: e.exerciseId,
        exercise_name: e.exerciseId,
        exercise_name_vi: null,
        category: 'compound',
        muscle_group: 'chest',
        sets: e.sets,
        reps_min: e.repsMin,
        reps_max: e.repsMax,
        rest_seconds: e.restSeconds,
        notes: e.notes,
        sort_order: j,
      })),
    })),
    type: 'full_body',
    source,
    description: 'Lịch thử',
    frequency: 2,
    training_days: 2,
    planned_exercises: days.flatMap((d) => d.exercises).length,
    is_active: 1,
  });
  const preset = build('plan_two_dumbbells_floor', 'Hai tạ đơn và sàn', draft.days);
  const plans = [preset],
    receipts = {};
  const stats = {
    currentWeekVolume: 0,
    previousWeekVolume: 0,
    workoutStreakWeeks: 0,
    weeklyAvgWeightKg: null,
    weightSource: null,
    volumeByMuscle: [],
    strength: [],
  };
  const active = () => plans.find((r) => r.is_active === 1) ?? null;
  const calls = (window.planTestCalls = []);
  const response = {
    name: 'Giáo án AI thử',
    description: 'Lịch đã chọn',
    rationale: 'Theo dụng cụ',
    frequency: 2,
    days: draft.days.map((d) => ({
      day_of_week: d.dayOfWeek,
      name: d.name,
      is_rest_day: d.isRestDay,
      exercises: d.exercises.map((e) => ({
        exercise_id: e.exerciseId,
        sets: e.sets,
        reps_min: e.repsMin,
        reps_max: e.repsMax,
        rest_seconds: e.restSeconds,
        notes: e.notes,
      })),
    })),
  };
  cap.nativePromise = async (p, m, b = {}, ...rest) => {
    if (p === 'Network' && m === 'getStatus') return { connected: true, connectionType: 'wifi' };
    if (p === 'MealPlanGroq' && m === 'status') return { configured: true };
    if (p === 'MealPlanGroq' && m === 'generate') {
      calls.push({ op: 'provider', owner: b.ownerId, generation: b.generation });
      return { status: 200, content: JSON.stringify(response) };
    }
    if (p !== 'MealPlanWorkout' || m !== 'apply') return original(p, m, b, ...rest);
    const c = b.command;
    calls.push({
      op: c.op,
      id: c.id,
      requestId: c.requestId,
      owner: b.ownerId,
      generation: b.generation,
    });
    let value = null;
    switch (c.op) {
      case 'fitnessHome':
        value = {
          plan: !!active(),
          day: null,
          active: null,
          defaultPlace: location.id,
          last: [],
          exercises: rows,
        };
        break;
      case 'fitnessPlans':
        value = { plans, activePlan: active() };
        break;
      case 'fitnessPlanDays':
        value = plans.find((r) => r.id === c.id)?.days ?? [];
        break;
      case 'fitnessPlanSummary':
        value = plans.find((r) => r.id === c.id) ?? null;
        break;
      case 'fitnessPlanReceipt':
        value = receipts[c.requestId] ?? null;
        break;
      case 'fitnessHistoryTrend':
        value = { stats, weeks: [] };
        break;
      case 'fitnessPlaces':
        value = [location];
        break;
      case 'fitnessDefaultPlace':
        value = location.id;
        break;
      case 'saveFitnessPlace':
        Object.assign(location, c.place);
        break;
      case 'setFitnessDefaultPlace':
        break;
      case 'fitnessFinderSchedule':
        value = schedule;
        break;
      case 'saveFitnessFinderSchedule':
        schedule = { weekdays: c.weekdays, minutes: c.minutes };
        break;
      case 'activateFitnessPlan':
        plans.forEach((r) => (r.is_active = +(r.id === c.id)));
        break;
      case 'createFitnessAiPlan':
      case 'saveFitnessPlan': {
        if (c.expectedActiveId !== undefined && c.expectedActiveId !== active()?.id)
          throw Error('Giáo án đang dùng đã thay đổi.');
        const d = c.draft,
          id =
            c.op === 'saveFitnessPlan' && active()?.source === 'custom' ? active().id : c.requestId;
        const next = build(id, d.name, d.days, c.op === 'saveFitnessPlan' ? 'custom' : 'ai');
        next.description = d.description ?? null;
        for (const row of plans) row.is_active = 0;
        const index = plans.findIndex((r) => r.id === id);
        if (index < 0) plans.push(next);
        else plans[index] = next;
        receipts[c.requestId] = { planId: id, kind: c.op };
        value = id;
        break;
      }
      default:
        return original(p, m, b, ...rest);
    }
    return { ownerId: b.ownerId, generation: b.generation, reason: '', value };
  };
}

export async function fitnessPlansStartup({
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
  const prefs = {
    age: 35,
    weekdays: [1, 4],
    minutes: 35,
    equipment: ['hex-dumbbell'],
    avoid: [],
    frequency: null,
    familiarVolume: false,
  };
  const option = recommendWorkout(prefs).plans.find(
    (p) => p.sourceId === 'plan_two_dumbbells_floor',
  );
  assert.ok(option);
  for (const filename of ['management-startup-fixture.js', 'fitness-startup-fixture.js']) {
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: await readFile(new URL(filename, import.meta.url), 'utf8'),
    });
  }
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + String(fixture) + ')(' + JSON.stringify(option) + ')',
  });
  const plans = '[data-rust-startup=fitness-plans] ',
    today = '[data-fitness-route="/training/today"] ';
  const noAngular = async () => {
    assert.equal(await ev("!!document.querySelector('[ng-version],ion-router-outlet')"), false);
    const fetched = await ev(
      "performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname.split('/').at(-1))",
    );
    assert.deepEqual(
      fetched.filter((n) => angular.has(n)),
      [],
    );
  };
  const go = (path) => cdp('Page.navigate', { url: origin + path });
  const calls = (op) => ev('planTestCalls.filter(c=>c.op===' + JSON.stringify(op) + ').length');
  await go('/training/plans');
  await wait(() => visible(plans + '#active-plan-title'), 'cold standalone Giáo án');
  await noAngular();
  assert.equal(await calls('fitnessPlanDays'), 0);
  await click(plans + '[data-testid=manual-plans]');
  await wait(() => visible(plans + '.plan-card'), 'manual catalogue');
  assert.equal(await calls('fitnessPlanDays'), 0);
  await click(plans + 'app-plan-preview summary');
  await wait(() => visible(plans + '.preview-day summary'), 'expanded plan detail');
  assert.equal(await calls('fitnessPlanDays'), 1);
  await textClick(plans + 'ion-button', 'Chỉnh giáo án');
  await wait(() => visible('#personal-plan-name'), 'editor name');
  await ev(
    "(()=>{const e=document.querySelector('#personal-plan-name');e.value='Lịch của An';e.dispatchEvent(new Event('input',{bubbles:true}));return true})()",
  );
  await textClick('ion-modal ion-button', 'Lưu giáo án');
  await wait(
    () =>
      ev(
        "document.querySelector('[data-rust-startup=fitness-plans] #active-plan-title')?.textContent==='Lịch của An'",
      ),
    'saved personal plan',
  );
  await noAngular();
  assert.equal(await calls('saveFitnessPlan'), 1);
  report.fitnessPlansEditor = true;
  await textClick(plans + 'ion-button', 'Tìm giáo án phù hợp');
  await wait(() => visible(plans + '[data-finder-avoid=none]'), 'adult Finder');
  await click(plans + '[data-finder-avoid=none]');
  await click(plans + '[data-finder-submit]');
  await wait(() => visible(plans + '.ai-plan-callout ion-button'), 'reviewed conditions');
  assert.equal(await calls('provider'), 0);
  await textClick(plans + '.ai-plan-callout ion-button', 'Soạn bản nháp');
  await wait(() => visible(plans + '[aria-label="Xem trước giáo án AI"]'), 'AI preview');
  assert.equal(await calls('createFitnessAiPlan'), 0);
  await textClick(plans + '[aria-label="Xem trước giáo án AI"] ion-button', 'Bỏ bản nháp');
  assert.equal(await calls('createFitnessAiPlan'), 0);
  await textClick(plans + '.ai-plan-callout ion-button', 'Soạn bản nháp');
  await wait(() => visible(plans + '[aria-label="Xem trước giáo án AI"]'), 'fresh AI preview');
  await textClick(plans + '[aria-label="Xem trước giáo án AI"] ion-button', 'Dùng giáo án này');
  await wait(() => visible(today + '[data-fit-today]'), 'accepted plan opens Today');
  assert.equal(await calls('createFitnessAiPlan'), 1);
  assert.equal(await calls('provider'), 2);
  assert.equal(
    await ev(
      "planTestCalls.every(c=>c.owner==='aaaaaaaaaaaaaaa'&&c.generation==='synthetic-dashboard-1')",
    ),
    true,
  );
  report.fitnessPlansFinderAi = true;
  await click(today + '[data-testid=workout-tab-plans]');
  await wait(
    () =>
      ev(
        "document.querySelector('[data-rust-startup=fitness-plans] #active-plan-title')?.textContent==='Giáo án AI thử'",
      ),
    'new active plan',
  );
  await ev('window.fitnessTestBack()');
  await wait(() => visible('[data-rust-startup=dashboard] .dashboard-hero'), 'Back to origin');
  await noAngular();
  report.fitnessPlansBack = true;
}
