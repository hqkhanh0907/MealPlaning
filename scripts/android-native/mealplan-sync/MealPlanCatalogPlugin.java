package com.healthmate.ai.sync;

import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;

@CapacitorPlugin(name = "MealPlanCatalog")
public final class MealPlanCatalogPlugin extends AccountDatabaseBridge {
    private static native String catalogNative(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException;

    @Override protected String scope() { return "catalog"; }

    @Override protected boolean accepts(String op) {
        return "insertIngredient".equals(op) || "updateIngredient".equals(op) || "deleteIngredient".equals(op);
    }

    @Override protected String execute(String directory, String owner, String database, String command, Runnable beforeWrite) throws IOException {
        return catalogNative(directory, owner, database, command, beforeWrite);
    }
}
