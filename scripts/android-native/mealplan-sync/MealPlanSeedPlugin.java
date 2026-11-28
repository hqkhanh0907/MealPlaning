package com.healthmate.ai.sync;

import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;

@CapacitorPlugin(name = "MealPlanSeed")
public final class MealPlanSeedPlugin extends AccountDatabaseBridge {
    private static native String seedNative(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException;

    @Override protected String scope() { return "seed"; }

    @Override protected boolean accepts(String op) { return "seedFoodCatalog".equals(op); }

    @Override protected String execute(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException {
        return seedNative(directory, owner, database, command, beforeWrite);
    }
}
