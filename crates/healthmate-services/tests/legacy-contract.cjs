const path = require("node:path");
const root = path.resolve(__dirname, "../../..");
require(require.resolve("tsx/cjs", {paths:[root]}));
const ai = path.join(root,"src/app/core/services/ai/prompts");
const models = path.join(root,"src/app/core/models");
const load = name => require(path.join(ai, name + ".prompt.ts"));
const { INGREDIENT_CATEGORIES } = require(path.join(models,"management.constants.ts"));
const { MEAL_LABELS } = require(path.join(models,"meal-plan.types.ts"));
const zeros = {calories:0,protein:0,carbs:0,fat:0,fiber:0};
const entries = {
    ingredient_lookup: ["ingredient-lookup","buildIngredientLookupPrompt","ingredientLookupResponseSchema","INGREDIENT_LOOKUP_SYSTEM_INSTRUCTION"],
    dish_autofill: ["dish-autofill","buildDishAutofillPrompt","dishAutofillResponseSchema","DISH_AUTOFILL_SYSTEM_INSTRUCTION"],
    daily_insight: ["daily-insight","buildDailyInsightPrompt","dailyInsightResponseSchema","DAILY_INSIGHT_SYSTEM_INSTRUCTION"],
    meal_plan_day: ["meal-plan-day","buildMealPlanDayPrompt","mealPlanDayResponseSchema","MEAL_PLAN_DAY_SYSTEM_INSTRUCTION"],
    menu_suggestion: ["menu-suggestion","buildMenuSuggestionPrompt","menuSuggestionResponseSchema","MENU_SUGGESTION_SYSTEM_INSTRUCTION"],
    training_plan: ["training-plan","buildTrainingPlanPrompt","aiTrainingPlanResponseSchema","TRAINING_PLAN_SYSTEM_INSTRUCTION"],
    food_photo_analysis: ["food-image-analysis","buildFoodImagePrompt","foodImageResponseSchema",null]
};
function template(key,build){
    if (key==="ingredient_lookup"||key==="dish_autofill") return build("{{name}}");
    if (key==="food_photo_analysis") return build("{{mealContext}}");
    if (key==="daily_insight") return build({date:"{{date}}",level:"{{level}}",logged:zeros,totals:zeros,targets:zeros,workoutVolumeKg:12345.6,workoutStreakWeeks:7654})
        .replace(/^calories:[\s\S]*?\nfiber:[^\n]+$/m,"{{nutrition}}").replace("12.345,6","{{volume}}").replace("7654","{{streak}}");
    if (key==="meal_plan_day") return build({date:"{{date}}",targets:zeros,logged:zeros,loggedMeals:["{{loggedMeals}}"],dishes:[]})
        .replace(/^- Calories:[\s\S]*?\n- Fiber:[^\n]+$/m,"{{budget}}").replace("- Không có món.","{{catalog}}");
    if (key==="menu_suggestion") return build({date:"{{date}}",mealType:"breakfast",targets:zeros,currentTotals:zeros,dishes:[]})
        .replace(MEAL_LABELS.breakfast.toLowerCase(),"{{mealLabel}}").replace("- Chưa đặt mục tiêu năng lượng.","{{calories}}")
        .replace("- Chưa đặt mục tiêu protein.","{{protein}}").replace("- Không có món.","{{catalog}}");
    return build({fitnessLevel:"{{level}}",exercises:[],weeklyVolumeKg:12345.6,workoutStreakWeeks:7654})
        .replace("Level: {{level}}","Level: {{level}}{{schedule}}").replace("12.345,6","{{volume}}").replace("7654","{{streak}}")
        .replace("- Không có bài tập.","{{catalog}}");
}
const contracts = {categories:INGREDIENT_CATEGORIES,mealLabels:MEAL_LABELS};
for(const [key,[file,build,schema,system]] of Object.entries(entries)){
    const module=load(file);
    contracts[key]={schema:module[schema].toJSONSchema({target:"draft-7"}),system:system?module[system]:null,template:template(key,module[build])};
}
module.exports={entries,load,contracts};
if (require.main===module) process.stdout.write(JSON.stringify(contracts,null,2)+"\n");
