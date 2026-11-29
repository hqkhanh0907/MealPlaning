package com.healthmate.ai.sync;

import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;

@CapacitorPlugin(name = "MealPlanWorkout")
public final class MealPlanWorkoutPlugin extends AccountDatabaseBridge {
    private static native String workoutNative(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException;

    @Override protected String scope() { return "workout"; }

    @Override protected boolean accepts(String op) {
        return switch (op) {
            case "cancelSession", "undoCancel", "removeExerciseFromSession", "deleteSet", "workoutSessionStatus" -> true;
            case "fitnessHome", "seedFitnessExercises", "seedFitnessPlans", "fitnessPlaces", "saveFitnessPlace" -> true;
            case "fitnessDefaultPlace", "fitnessLastSets" -> true;
            case "fitnessHistoryList", "fitnessHistoryTrend", "deleteHistorySession" -> true;
            case "fitnessLibraryExercises" -> true;
            case "fitnessPlans", "fitnessPlanDays", "fitnessFinderSchedule", "saveFitnessFinderSchedule", "activateFitnessPlan" -> true;
            case "fitnessPlanSummary", "saveFitnessPlan", "createFitnessAiPlan", "setFitnessDefaultPlace", "fitnessPlanReceipt" -> true;
            case "addSet", "skipSet", "completeSession", "reviseCompletedSet", "getSession", "getActiveSession" -> true;
            case "previewMovements", "startGuidedSession", "startFreeSession", "startComposedSession", "replaySession" -> true;
            case "replaceMovement", "addExerciseToSession", "getWorkoutExercise" -> true;
            case "recordCompletionNote", "confirmNextLoad", "completionSummary" -> true;
            default -> false;
        };
    }

    @Override protected String execute(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException {
        return workoutNative(directory, owner, database, command, beforeWrite);
    }
}
