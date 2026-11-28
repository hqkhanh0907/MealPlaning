package com.healthmate.ai.sync;

import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;

@CapacitorPlugin(name = "MealPlanMeals")
public final class MealPlanMealsPlugin extends AccountDatabaseBridge {
    private static native String mealsNative(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException;

    @Override protected String scope() { return "meals"; }

    @Override protected boolean accepts(String op) {
        return "markCompleted".equals(op) || "unmarkCompleted".equals(op) || "editServings".equals(op)
            || "getOrCreateDay".equals(op) || "addToSlot".equals(op) || "addToDayMeal".equals(op)
            || "deletePlannedDish".equals(op) || "restorePlannedDish".equals(op) || "movePlannedDish".equals(op)
            || "getCopySource".equals(op) || "replaceDatePlan".equals(op) || "copyDayIntoEmpty".equals(op) || "copyPreviousWeek".equals(op)
            || "listRecentLogged".equals(op);
    }

    @Override protected String execute(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException {
        return mealsNative(directory, owner, database, command, beforeWrite);
    }
}
