const {entries,load,contracts} = require("./legacy-contract.cjs");
const shared = {calories:2000,protein:100,carbs:240,fat:50,fiber:22};
const logged = {calories:481.125,protein:40.5,carbs:110,fat:30,fiber:12};
const dish={id:"soup", name:"Canh rau", meal_tag:"dinner",total_calories:201.5,total_protein:12.2,total_carbs:6,total_fat:12,total_fiber:3.7};
const exercise={id:"goblet-squat",name:"Goblet squat",name_vi:"Squat ôm tạ",muscle_group:"quads",category:"strength",equipment:"dumbbell"};
const inputs={
    ingredient_lookup:{name:"  Tôm {{level}}  "},
    dish_autofill:{dishName:" Phở  bò ", dbIngredients:[{id:"inx",name:"Thịt bò"}]},
    daily_insight:{date:"2026-11-28",level:"advanced",totals:shared,targets:{...shared,fiber:0},logged,workoutVolumeKg:12345.6,workoutStreakWeeks:4},
    meal_plan_day:{date:"2026-11-28",targets:{...shared,fiber:0},logged:{...logged,carbs:null},loggedMeals:["lunch","snack"],dishes:[dish]},
    menu_suggestion:{date:"2026-11-28",mealType:"dinner",targets:shared,currentTotals:logged,dishes:[dish]},
    training_plan:{profile:{fitness_level:"intermediate"},exercises:[exercise],progress:{currentWeekVolume:12345.6,workoutStreakWeeks:4}},
    food_photo_analysis:{mealContext:"Bữa tối",image:{mimeType:"image/png",data:"c3ludGhldGlj"}}
};
const row={exercise_id:exercise.id,sets:2,reps_min:6,reps_max:8,rest_seconds:60,notes:null};
const outputs={
    ingredient_lookup:{name:" Tôm ",category:"ca & hai san",calories:100,protein:15,carbs:2,fat:3,fiber:0,confidence:"high"},
    dish_autofill:{ingredients:[{name:"Thit bo",gram_weight:200,category:"Thịt",calories_per_100g:200,protein_per_100g:20,carbs_per_100g:0,fat_per_100g:2,fiber_per_100g:0,confidence:"medium"}]},
    daily_insight:{tone:"info",title:"  Tổng quan ",body:"Lịch ăn",action:"Ghi bữa trưa"},
    meal_plan_day:{items:[{dish_id:"soup",meal_type:"dinner",servings:1.2,reason:" Có rau "}]},
    menu_suggestion:{suggestions:[{dish_id:"soup",servings:1.2,reason:" Có rau "}]},
    training_plan:{name:"Giáo án",description:"Bản nháp",frequency:3,rationale:"Hai buổi",days:Array.from({length:7},(_,i)=>({day_of_week:i,name:"Ngày "+i,is_rest_day:i>1,exercises:i>1?[]:[row]}))},
    food_photo_analysis:{overall_confidence:"medium",image_quality_warning:null,items:[{name:" Canh ",estimated_grams:200,calories:75,protein:3,carbs:8,fat:2,fiber:3,confidence:"medium",warning:"  "}]}
};
for(const [name,[file,build,schema]] of Object.entries(entries)){
    const input=inputs[name];
    const arg=name==="ingredient_lookup"?input.name:name==="dish_autofill"?input.dishName:name==="food_photo_analysis"?input.mealContext:
        name==="training_plan"?{fitnessLevel:input.profile.fitness_level,exercises:input.exercises,weeklyVolumeKg:input.progress.currentWeekVolume,workoutStreakWeeks:input.progress.workoutStreakWeeks}:input;
    const module=load(file);
    module[schema].parse(outputs[name]);
    console.log(JSON.stringify({name,input,output:outputs[name],prompt:module[build](arg),system:contracts[name].system,schema:contracts[name].schema}));
}
