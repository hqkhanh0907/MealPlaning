import type { Database } from '../database/database';
import { NUTRIENTS, ZERO_TOTALS, type NutritionTotals } from '../../models/nutrition';
import {
  DISH_PER_SERVING,
  effectivePlannedNutrient,
} from '../../repositories/dish-per-serving.sql';
const DAILY_NUTRITION_SUM = NUTRIENTS.map(
  (nutrient) => `COALESCE(SUM(${effectivePlannedNutrient(nutrient)}), 0) AS ${nutrient}`,
).join(', ');

export async function readDailyNutritionTotals(
  db: Database,
  date: string,
): Promise<NutritionTotals> {
  const row = await db.getOne<NutritionTotals>(
    `SELECT ${DAILY_NUTRITION_SUM}
       FROM day_plan dp
       INNER JOIN meal_slot ms       ON ms.day_plan_id = dp.id
       INNER JOIN planned_dish pd    ON pd.meal_slot_id = ms.id
       INNER JOIN ${DISH_PER_SERVING} dwt ON dwt.id = pd.dish_id
       WHERE dp.date = ?`,
    [date],
  );
  return row ?? { ...ZERO_TOTALS };
}
