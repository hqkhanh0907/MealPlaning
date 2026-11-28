package com.healthmate.ai.sync;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.json.JSONObject;
import org.junit.Test;

public final class GroqGenerateSessionTest {
    private SessionVault.Session session(String generation, String key) throws Exception {
        return new SessionVault.Session(new JSONObject().put("ownerId", "aaaaaaaaaaaaaaa")
            .put("generation", generation).put("groqKey", key).put("groqRevision", "synthetic-revision"));
    }

    @Test public void aPreviousLoginCannotSendWithTheNewLoginKey() throws Exception {
        SessionVault.Session current = session("new", "synthetic-key");
        assertThrows(SessionVault.SessionChanged.class, () -> MealPlanGroqPlugin.authorizeGeneration(current, "old"));
        assertThrows(SessionVault.SessionChanged.class, () -> MealPlanGroqPlugin.authorizeGeneration(current, JSONObject.NULL));
        MealPlanGroqPlugin.authorizeGeneration(current, "new");
        MealPlanGroqPlugin.authorizeGeneration(current, null);
    }

    @Test public void staleGenerationPrecedesMissingCredential() throws Exception {
        SessionVault.Session noKey = session("new", "");
        assertThrows(SessionVault.SessionChanged.class, () -> MealPlanGroqPlugin.authorizeGeneration(noKey, "old"));
        assertEquals("groq_not_configured", assertThrows(GroqTransport.Failure.class,
            () -> MealPlanGroqPlugin.authorizeGeneration(noKey, "new")).code);
    }

    @Test public void configuringTheFirstKeyRequiresTheDisplayedLoginButNoExistingKey() throws Exception {
        SessionVault.Session current = session("new", "");
        MealPlanGroqPlugin.checkGeneration(current, "new");
        MealPlanGroqPlugin.checkGeneration(current, null);
        assertThrows(SessionVault.SessionChanged.class, () -> MealPlanGroqPlugin.checkGeneration(current, "old"));
        assertThrows(SessionVault.SessionChanged.class, () -> MealPlanGroqPlugin.checkGeneration(current, JSONObject.NULL));
    }
}
