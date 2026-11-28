process.env.WORKOUT_MOVEMENT_ORACLE_REVISION =
  process.env.FITNESS_HISTORY_ORACLE_REVISION || '40a78411c2a018b64ac0d945de753bff429da689';
const { runCases } = require('../../../../core/account/workout-movement.oracle.cjs');
const {
  addCalendarDays,
  localIsoDate,
  mondayOfWeek,
  parseLocalDate,
} = require('../../../../core/utils/local-date.ts');

const list = { op: 'fitnessHistoryList' };
const trend = (today = '2025-02-03') => ({ op: 'fitnessHistoryTrend', today });
const remove = (id) => ({ op: 'deleteHistorySession', id });
const clear = 'DELETE FROM workout_set; DELETE FROM workout_exercise; DELETE FROM workout_session;';
const many = Array.from({ length: 24 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return `INSERT INTO workout_session(id,date,mode,status,started_at,completed_at,created_at)
    VALUES('list-${n}','2025-02-${n}','free','completed','2025-02-${n}T01:00:00Z','2025-02-${n}T02:00:00Z','2025-02-${n}');`;
}).join('\n');
const strength = `INSERT INTO exercise(id,name,name_vi,muscle_group,category,equipment,source,created_at)
  VALUES('bench-press','Bench press','Đẩy tạ','chest','compound','Barbell','db','2025-01-01');
UPDATE workout_exercise SET exercise_id='bench-press' WHERE id='h-a';
UPDATE workout_set SET weight_kg=61.25,reps=8,effort='maxed' WHERE id='h-set';
UPDATE workout_session SET total_volume=490 WHERE id='history';`;
const timed = `INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,duration_seconds,rest_seconds,completed_at,created_at,status)
VALUES('time','h-z',1,0,0,65,45,'2025-02-03','2025-02-03','logged');`;
const weights = `INSERT INTO weight_log(id,date,weight_kg,created_at) VALUES
 ('old','2025-01-27',102,'2025-01-27'),('first','2025-01-28',68.25,'2025-01-28'),('last','2025-02-03',70.0,'2025-02-03');`;
const cutoff = ['abs', 'back', 'biceps', 'calves', 'chest', 'glutes', 'quads', 'shoulders']
  .map((g, i) => {
    const id = '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0');
    return (
      "INSERT INTO exercise(id,name,name_vi,muscle_group,category,equipment,source,created_at) VALUES('tie-" +
      g +
      "','Tie','Kiểm','" +
      g +
      "','compound','unknown','db','2025-02-03');" +
      "INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order) VALUES('" +
      id +
      "','history','tie-" +
      g +
      "'," +
      i +
      ');' +
      "INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,status,created_at) VALUES('set-" +
      g +
      "','" +
      id +
      "',1,20,5,90,'logged','2025-02-03');"
    );
  })
  .join('\n');
const cases = [
  [
    'weight falls back to current profile',
    trend(),
    `INSERT INTO user_profile(id,height_cm,weight_kg,birth_date,gender,goal,fitness_level,bmr,tdee,target_calories,target_protein)
    VALUES('profile',172,64.25,'1991-01-10','male','maintain','beginner',1600,2100,2100,110)`,
  ],
  [
    'streak counts only the most recent twelve weeks',
    trend(),
    clear +
      Array.from({ length: 13 }, (_, i) => {
        const day = localIsoDate(addCalendarDays(parseLocalDate('2025-02-03'), -7 * i));
        const id = '00000000-0000-4000-8000-' + String(100 + i).padStart(12, '0');
        return `INSERT INTO workout_session(id,date,mode,status,started_at,completed_at,created_at,total_volume)
      VALUES('week-${i}','${day}','free','completed','${day}T01:00:00Z','${day}T02:00:00Z','${day}',25);
      INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order) VALUES('${id}','week-${i}','push-up',0);
      INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,status,created_at)
        VALUES('weekly-set-${i}','${id}',1,5,5,0,'logged','${day}');`;
      }).join('\n'),
  ],
  ['tie crosses sixth muscle cutoff', trend(), 'DELETE FROM workout_set;' + cutoff],
  ['empty list', list, clear],
  ['empty trend', trend(), clear],
  ['hydrated list', list],
  ['capped at 20 most recent', list, many],
  [
    'end time decides same-day order',
    list,
    "UPDATE workout_session SET date='2025-02-03' WHERE id='null-history'",
  ],
  [
    'list uses completed timestamp',
    list,
    "UPDATE workout_session SET completed_at='2025-02-03T23:00:00Z' WHERE id='cancelled';",
  ],
  ['current week sets versus stored total', trend()],
  ['previous week', trend('2025-02-10'), strength],
  [
    'eight-week window across year',
    trend('2025-01-01'),
    "UPDATE workout_session SET date='2024-12-30',total_volume=1250.25 WHERE id='history'",
  ],
  ['estimated strength', trend(), strength],
  ['max effort single rep', trend(), strength + "UPDATE workout_set SET reps=1 WHERE id='h-set'"],
  [
    'easy sets do not yield strength estimate',
    trend(),
    strength + "UPDATE workout_set SET effort='easy' WHERE id='h-set'",
  ],
  ['timed set counts toward streak', trend(), timed + "DELETE FROM workout_set WHERE id='h-set'"],
  [
    'skipped and unknown units',
    trend(),
    timed +
      "UPDATE workout_set SET legacy_unit_unknown=1 WHERE id='h-set';UPDATE workout_set SET status='skipped' WHERE id='time';",
  ],
  ['seven-day weight average', trend(), weights],
  [
    'equal muscle volume and equal Epley values',
    trend(),
    strength +
      `
       INSERT INTO exercise(id,name,name_vi,muscle_group,category,equipment,source,created_at)
         VALUES('squat','Squat','Gánh tạ','quads','compound','barbell','db','2025-01-01');
       UPDATE workout_exercise SET exercise_id='squat' WHERE id='h-z';
       INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,status,effort,created_at)
         VALUES('squat-max','h-z',1,61.25,8,90,'logged','maxed','2025-02-03');`,
  ],
  ['empty session deletion', remove('null-history')],
  ['session and children deletion', remove('history'), timed],
  ['missing deletion', remove('missing')],
  ['reject active deletion', remove('current')],
  ['reject cancelled deletion', remove('cancelled')],
  [
    'rollback after child deletes',
    remove('history'),
    "CREATE TRIGGER reject_history BEFORE DELETE ON workout_session BEGIN SELECT RAISE(ABORT,'history rejected'); END;",
  ],
];
runCases(
  cases,
  async (repo, c) => {
    if (c.op === 'fitnessHistoryList') return repo.recentSessions(20);
    if (c.op === 'deleteHistorySession') return repo.deleteCompletedSession(c.id);
    const day = parseLocalDate(c.today),
      monday = mondayOfWeek(day),
      first = addCalendarDays(monday, -49);
    const [stats, volumes] = await Promise.all([
      repo.progressSummary(day),
      repo.weeklyVolumes(localIsoDate(first), localIsoDate(addCalendarDays(monday, 6))),
    ]);
    const totals = new Map(volumes.map((row) => [row.week_start, row.volume]));
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const date = localIsoDate(addCalendarDays(first, i * 7));
      return { date, volume: totals.get(date) ?? 0 };
    });
    return { stats, weeks };
  },
  'fitness history',
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
