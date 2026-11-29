const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '../../../../../..');
const app = createRequire(path.join(root, 'package.json'));
app('tsx/cjs');
const { SEED_EXERCISES } = app('./src/app/core/models/fitness-seed.ts');
const { indexExercise, filterExerciseIndex, discoveryMuscleLabels, exerciseEquipmentLabel } = app(
  './src/app/core/models/exercise-discovery.ts',
);
const { exerciseGuide } = app('./src/app/core/models/exercise-guides.ts');
const { fitnessCatalog } = app('./src/app/features/fitness/leptos/standalone/catalog-platform.ts');

async function main() {
  const dir = path.resolve(process.argv[2]);
  const wasm = await import(pathToFileURL(path.join(dir, 'healthmate_dashboard.js')));
  await wasm.default({
    module_or_path: fs.readFileSync(path.join(dir, 'healthmate_dashboard_bg.wasm')),
  });
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE exercise(id PRIMARY KEY,name_vi,category,row_json)');
  const insert = db.prepare('INSERT INTO exercise VALUES(?,?,?,?)');
  for (const ex of [
    ...SEED_EXERCISES.map((x) => ({ ...x, source: 'db', created_at: 't' })),
    {
      id: 'own',
      name: 'Custom',
      name_vi: 'Bài tự tạo',
      muscle_group: 'quads',
      equipment: 'Dumbbells',
      source: 'custom',
      category: 'isolation',
    },
  ]) {
    insert.run(ex.id, ex.name_vi, ex.category, JSON.stringify(ex));
  }
  const exercises = db
    .prepare(
      "SELECT row_json FROM exercise ORDER BY CASE category WHEN 'compound' THEN 0 WHEN 'isolation' THEN 1 ELSE 2 END,name_vi COLLATE NOCASE ASC LIMIT 1000",
    )
    .all()
    .map((x) => JSON.parse(x.row_json));
  const index = exercises.map(indexExercise),
    catalog = fitnessCatalog(wasm);
  const cases = [
    { query: '', muscle: null, equipment: null, available: null },
    { query: 'day ta', muscle: null, equipment: null, available: null },
    { query: '', muscle: 'chest', equipment: null, available: null },
    { query: '', muscle: null, equipment: 'dumbbell', available: ['hex-dumbbell'] },
    { query: '', muscle: null, equipment: null, available: [] },
    { query: 'không có xxxxxxxxx', muscle: null, equipment: null, available: null },
  ];
  catalog.load(exercises);
  const expected = cases.map((filter) =>
    filterExerciseIndex(index, filter).map((r) => ({
      id: r.exercise.id,
      name: r.exercise.name_vi || r.exercise.name,
      match: r.muscleMatch,
      equipment: r.required?.map(exerciseEquipmentLabel) ?? null,
    })),
  );
  cases.forEach((v, i) =>
    assert.deepEqual(
      catalog.query({
        query: v.query,
        muscle: v.muscle,
        gear: v.equipment,
        available: v.available,
        place: null,
        name: null,
      }).rows,
      expected[i],
    ),
  );
  console.log(
    JSON.stringify({ angularRows: exercises.length, rankingCases: expected.map((r) => r.length) }),
  );
  assert.equal(
    typeof wasm.openStandaloneFitnessLibrary,
    'function',
    'Missing standalone exercise library',
  );
  const places = [
    { id: 'home', name: 'Nhà', equipment: null },
    { id: 'gym', name: 'Phòng gym', equipment: [] },
    { id: 'outside', name: 'Ngoài trời', equipment: ['hex-dumbbell'] },
  ];
  const writes = [],
    nav = [];
  let current = true,
    readFailure = false,
    failSave = false,
    placeFailure = false;
  const effects = (op, p) => {
    switch (op) {
      case 'current':
        return current;
      case 'focus':
      case 'render':
      case 'seedReady':
        return;
      case 'seed':
        return;
      case 'exercises':
        if (readFailure) throw Error('read unavailable');
        return exercises;
      case 'places':
        if (placeFailure) throw Error('place read failed');
        return places;
      case 'savePlace':
        writes.push(p);
        if (failSave) throw Error('save unavailable');
        places[places.findIndex((r) => r.id === p.id)] = structuredClone(p);
        return;
      case 'configureIndex':
        return catalog.load(p);
      case 'searchIndex':
        return catalog.query(p);
      case 'inventory':
        return catalog.inventory(p);
      case 'guide':
        return exerciseGuide(p) ?? null;
      case 'presentGuide':
        return true;
      case 'dismissGuide':
        return true;
      case 'changed':
        return;
      case 'navigate':
        nav.push(p);
        return true;
      default:
        throw Error('Unexpected library operation ' + op);
    }
  };
  const session = wasm.openStandaloneFitnessLibrary('aaaaaaaaaaaaaaa', 'g1', effects);
  const act = (k, v = '') => session.action(k, v),
    state = () => JSON.parse(session.snapshot());
  try {
    await session.enter();
    assert.deepEqual(state().results.rows, expected[0].slice(0, 40));
    await act('more');
    assert.deepEqual(state().results.rows, expected[0].slice(0, 80));
    await act('query', cases[1].query);
    assert.deepEqual(state().results.rows, expected[1].slice(0, 80));
    await act('clearQuery');
    await act('openFilters');
    await act('muscle', 'chest');
    await act('showResults');
    assert.deepEqual(state().results.rows, expected[2].slice(0, 80));
    assert.equal(state().results.group, discoveryMuscleLabels.chest);
    await act('clearMuscle');
    await act('openFilters');
    await act('gear', 'dumbbell');
    await act('place', 'outside');
    await act('showResults');
    assert.deepEqual(state().results.rows, expected[3].slice(0, 80));
    assert.equal(state().results.place, 'Ngoài trời');
    await act('reset');
    await act('openFilters');
    await act('place', 'gym');
    await act('showResults');
    assert.deepEqual(state().results.rows, expected[4].slice(0, 80));
    await act('openFilters');
    await act('editPlace');
    await act('placeName', '😀'.repeat(25));
    await act('savePlace');
    assert.equal(writes.length, 0);
    await act('placeName', '  Phòng tập mới  ');
    await act('toggleGear', 'dumbbell');
    failSave = true;
    await act('savePlace');
    assert.equal(state().saveError, true);
    failSave = false;
    await act('savePlace');
    assert.deepEqual(writes.at(-1), { id: 'gym', name: 'Phòng tập mới', equipment: ['dumbbell'] });
    assert.equal(state().view, 'filters');
    assert.equal(session.back(), true);
    assert.equal(state().view, 'results');
    assert.equal(session.back(), false);
    await act('reset');
    await act('query', 'Bài tự tạo');
    await act('pick', 'own');
    assert.equal(state().guide.id, 'own');
    assert.equal(state().guide.guide, null);
    await act('dismissGuide');
    assert.equal(state().guide, null);
    await act('query', '');
    await act('pick', expected[0][0].id);
    assert.ok(state().guide.guide.illustration.frames.length > 0);
    await act('dismissGuide');
    await act('query', cases[5].query);
    assert.equal(state().results.total, 0);
    session.detach();
    await session.enter();
    assert.equal(state().query, cases[5].query);
    placeFailure = true;
    await act('reloadPlaces');
    assert.equal(state().placeError, true);
    placeFailure = false;
    await act('reloadPlaces');
    assert.equal(state().placeError, false);
    readFailure = true;
    await session.refresh();
    assert.ok(state().error);
    readFailure = false;
    await act('retry');
    assert.equal(state().error, '');
    await act('leave');
    assert.deepEqual(nav, ['back']);
    current = false;
    await assert.rejects(act('openFilters'));
    assert.equal(writes.length, 2);
    let releaseExercises;
    let readCalls = 0;
    let writeCalls = 0;
    let committed = false;
    let lostReply = true;
    let publications = 0;
    let failReadback = false;
    const another = wasm.openStandaloneFitnessLibrary('b', 'g', (op, value) => {
      if (op === 'current') return true;
      if (op === 'exercises') {
        readCalls++;
        return new Promise((resolve) => {
          releaseExercises = () => resolve(exercises);
        });
      }
      if (op === 'places') {
        if (failReadback) throw Error('Read offline');
        return [
          { id: 'home', name: committed ? 'Đã lưu' : 'Nhà', equipment: committed ? [] : null },
        ];
      }
      if (op === 'savePlace') {
        writeCalls++;
        committed = true;
        if (lostReply) throw Error('Response lost after commit');
        return;
      }
      if (op === 'changed') {
        publications++;
        return;
      }
      return effects(op, value);
    });
    try {
      const one = another.enter(),
        two = another.enter();
      await new Promise((r) => setImmediate(r));
      assert.equal(readCalls, 1, 'Parallel entry coalesces exercise reads');
      releaseExercises();
      await Promise.all([one, two]);
      const step = (type, value = '') => another.action(type, value);
      await step('openFilters');
      await step('place', 'home');
      await step('editPlace');
      await step('placeName', 'Đã lưu');
      await step('savePlace');
      assert.equal(JSON.parse(another.snapshot()).saveError, true);
      failReadback = true;
      lostReply = false;
      await step('savePlace');
      assert.equal(writeCalls, 1, 'Blocked readback must not repeat an uncertain write');
      assert.equal(publications, 0);
      failReadback = false;
      await step('savePlace');
      assert.equal(writeCalls, 1, 'Recover a committed write without issuing a duplicate');
      assert.equal(publications, 1);
      assert.equal(JSON.parse(another.snapshot()).view, 'filters');
    } finally {
      another.free();
    }
  } finally {
    session.free();
    catalog.free();
    db.close();
  }
  console.log('Library state, page ordering, place persistence, retries, origin and guide passed.');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
