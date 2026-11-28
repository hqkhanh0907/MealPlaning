const { runCases } = require('./workout-movement.oracle.cjs');
const note = { op: 'recordCompletionNote', id: 'movement', note: '  Đã tập 🍱  ' };
const summary = { op: 'completionSummary', id: 'current' };
const next = { op: 'confirmNextLoad', id: 'movement', kg: 24 };
const completed = "UPDATE workout_session SET status='completed' WHERE id='current';";
const fixture =
  completed +
  "UPDATE workout_session SET place_id='gym' WHERE id='history';" +
  "UPDATE workout_exercise SET exercise_id='dumbbell-floor-press',planned_max=8,planned_sets=2 WHERE id='movement';" +
  "INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,status,effort,created_at) VALUES('s1','movement',1,20,9,90,'logged','hard','2026-11-28'),('s2','movement',2,20,8,90,'logged','easy','2026-11-28');";
const cases = [
  ['trim spaces and emoji', note, completed],
  ['trim js BOM', { ...note, note: '\uFEFFOK\uFEFF' }, completed],
  ['NEL is a note', { ...note, note: '\u0085' }, completed],
  ['whitespace only', { ...note, note: '\u00a0 \uFEFF' }, completed],
  ['150 emoji', { ...note, note: '🎂'.repeat(150) }, completed],
  ['151 emoji', { ...note, note: '🎂'.repeat(151) }, completed],
  [
    'same note schedules workspace',
    note,
    completed + "UPDATE workout_exercise SET completion_note='Đã tập 🍱' WHERE id='movement'",
  ],
  ['note active', note, ''],
  ['note missing row', { ...note, id: 'missing' }, completed],
  ['summary missing', { ...summary, id: 'missing' }, fixture],
  ['heavier at same venue', summary, fixture],
  ['no venue', summary, fixture + "UPDATE workout_session SET place_id=NULL WHERE id='current'"],
  ['empty venue', summary, fixture + "UPDATE workout_session SET place_id='' WHERE id='current'"],
  ['wrong venue', summary, fixture + "UPDATE workout_session SET place_id='B' WHERE id='history'"],
  ['no heavier', summary, fixture + "UPDATE workout_set SET weight_kg=20 WHERE id='h-set'"],
  [
    'timed',
    summary,
    fixture + "UPDATE workout_exercise SET exercise_id='side-plank' WHERE id='movement'",
  ],
  ['non-final easy', summary, fixture + "UPDATE workout_set SET effort='hard' WHERE id='s2'"],
  [
    'legacy unknown',
    summary,
    fixture + "UPDATE workout_set SET legacy_unit_unknown=1 WHERE id='s1'",
  ],
  ['skipped', summary, fixture + "UPDATE workout_set SET status='skipped' WHERE id='s1'"],
  ['unequal weights', summary, fixture + "UPDATE workout_set SET weight_kg=18 WHERE id='s1'"],
  ['below target', summary, fixture + "UPDATE workout_set SET reps=7 WHERE id='s2'"],
  [
    'fractional prescription',
    summary,
    fixture + "UPDATE workout_exercise SET planned_max=7.5,planned_sets=1.5 WHERE id='movement'",
  ],
  [
    'negative prescription',
    summary,
    fixture + "UPDATE workout_exercise SET planned_max=-2,planned_sets=-1 WHERE id='movement'",
  ],
  [
    'also suggests on active',
    summary,
    fixture + "UPDATE workout_session SET status='active' WHERE id='current'",
  ],
  ['confirm increase', next, fixture],
  ['confirm maximum', { ...next, kg: 500 }, fixture],
  [
    'unbounded stored target before JSON',
    next,
    fixture + "UPDATE workout_exercise SET planned_max=-1e999 WHERE id='movement'",
  ],
  [
    'unbounded stored count before JSON',
    summary,
    fixture + "UPDATE workout_exercise SET planned_sets=-1e999 WHERE id='movement'",
  ],
  [
    'unbounded stored repetitions before JSON',
    summary,
    fixture + "UPDATE workout_set SET reps=1e999 WHERE id='s1'",
  ],
  [
    'unbounded duration still marks a timed set',
    summary,
    fixture + "UPDATE workout_set SET duration_seconds=1e999 WHERE id='s1'",
  ],
  [
    'clear load on unbounded stored weight',
    { ...next, kg: null },
    fixture + "UPDATE workout_set SET weight_kg=1e999 WHERE workout_exercise_id='movement'",
  ],
  ['clear', { ...next, kg: null }, fixture],
  ['equal', { ...next, kg: 20 }, fixture],
  ['too heavy', { ...next, kg: 500.01 }, fixture],
  ['nonfinite', { ...next, kg: 'invalid' }, fixture],
  ['missing move', { ...next, id: 'missing' }, fixture],
  [
    'confirm active',
    next,
    fixture + "UPDATE workout_session SET status='active' WHERE id='current'",
  ],
  ['insufficient sets', next, fixture + "DELETE FROM workout_set WHERE id='s1'"],
  [
    'confirm fractional prescription',
    next,
    fixture + "UPDATE workout_exercise SET planned_max=7.5,planned_sets=1.5 WHERE id='movement'",
  ],
  [
    'note trigger rollback',
    note,
    completed +
      "CREATE TRIGGER fault BEFORE UPDATE OF completion_note ON workout_exercise BEGIN SELECT RAISE(ABORT,'refuse note'); END",
  ],
  [
    'confirmation trigger rollback',
    next,
    fixture +
      "CREATE TRIGGER fault BEFORE UPDATE OF next_weight_kg ON workout_exercise BEGIN SELECT RAISE(ABORT,'refuse next'); END",
  ],
];
runCases(
  cases,
  (repo, c) => {
    switch (c.op) {
      case 'recordCompletionNote':
        return repo.recordCompletionNote(c.id, c.note);
      case 'completionSummary':
        return repo.completionSummary(c.id);
      case 'confirmNextLoad':
        return repo.confirmNextLoad(c.id, c.kg === 'invalid' ? Infinity : c.kg);
    }
  },
  'workout review',
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
