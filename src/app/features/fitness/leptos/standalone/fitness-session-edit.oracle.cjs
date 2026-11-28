process.env.WORKOUT_MOVEMENT_ORACLE_REVISION =
  process.env.FITNESS_REPOSITORY_ORACLE_REVISION || '367faac28f12fedbcb9a0b7ef82b18dcb87d4cfe';
const { runCases } = require('../../../../core/account/workout-movement.oracle.cjs');
const add =
  "INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,status,created_at) VALUES('s1','movement',1,10,8,90,'logged','2026-11-28'),('s2','movement',2,10,7,90,'logged','2026-11-28'),('s3','movement',3,10,0,90,'skipped','2026-11-28');UPDATE workout_exercise SET next_weight_kg=25 WHERE id='movement';";
const remove = { op: 'removeExerciseFromSession', id: 'movement' },
  del = { op: 'deleteSet', id: 's2' },
  cancel = { op: 'cancelSession', id: 'current', now: '2026-11-28T19:00:00.000Z' },
  undo = { op: 'undoCancel', id: 'cancelled' };
const other = "UPDATE workout_session SET status='cancelled' WHERE id='current';";
const cases = [
  ['missing set', { ...del, id: 'missing' }],
  ['middle set', del, add],
  ['first set', { ...del, id: 's1' }, add],
  ['skipped set', { ...del, id: 's3' }, add],
  ['completed set', { ...del, id: 'h-set' }],
  [
    'set rollback',
    del,
    add +
      "CREATE TRIGGER abort_set BEFORE UPDATE OF set_number ON workout_set BEGIN SELECT RAISE(ABORT,'refused renumber'); END",
  ],
  ['empty move', remove],
  ['with sets', remove, add],
  ['missing move', { ...remove, id: 'missing' }],
  ['completed move', { ...remove, id: 'h-a' }],
  [
    'move rollback',
    remove,
    add +
      "CREATE TRIGGER abort_move BEFORE DELETE ON workout_exercise BEGIN SELECT RAISE(ABORT,'refused remove'); END",
  ],
  ['cancel', cancel, add],
  ['cancelled', { ...cancel, id: 'cancelled' }],
  ['cancel completed', { ...cancel, id: 'history' }],
  ['cancel missing', { ...cancel, id: 'missing' }],
  ['invalid time on active', { ...cancel, now: null }],
  ['invalid time on cancelled', { ...cancel, now: null, id: 'cancelled' }],
  [
    'cancel rollback',
    cancel,
    "CREATE TRIGGER cancel_fails BEFORE UPDATE OF status ON workout_session BEGIN SELECT RAISE(ABORT,'cancel failed'); END",
  ],
  ['undo', undo, other],
  ['undo conflicts with another active', undo],
  ['undo on active', { ...undo, id: 'current' }],
  ['undo on completed', { ...undo, id: 'history' }],
  ['undo missing', { ...undo, id: 'missing' }],
];
runCases(
  cases,
  (repo, c) => {
    switch (c.op) {
      case 'removeExerciseFromSession':
        return repo.removeExerciseFromSession(c.id);
      case 'deleteSet':
        return repo.deleteSet(c.id);
      case 'cancelSession':
        return repo.cancelSession(c.id, new Date(c.now === null ? NaN : c.now));
      case 'undoCancel':
        return repo.undoCancel(c.id);
    }
  },
  'workout removal and cancellation',
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
