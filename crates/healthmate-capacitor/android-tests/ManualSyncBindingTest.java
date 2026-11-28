package com.healthmate.ai.sync;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.json.JSONObject;
import org.junit.Test;

public class ManualSyncBindingTest {
    @Test public void onlyTheExpectedAccountGenerationCanReceiveBoundSyncState() throws Exception {
        SessionVault.Session current = new SessionVault.Session(new JSONObject()
            .put("ownerId","aaaaaaaaaaaaaaa").put("generation","g2").put("reason","session_expired"));
        assertTrue(MealPlanSyncPlugin.matchesSyncBinding(current,"aaaaaaaaaaaaaaa","g2"));
        assertFalse(MealPlanSyncPlugin.matchesSyncBinding(current,"aaaaaaaaaaaaaaa","g1"));
        assertFalse(MealPlanSyncPlugin.matchesSyncBinding(current,"bbbbbbbbbbbbbbb","g2"));
        assertFalse(MealPlanSyncPlugin.matchesSyncBinding(null,"aaaaaaaaaaaaaaa","g2"));
        assertFalse(MealPlanSyncPlugin.matchesSyncBinding(current,null,"g2"));
        assertFalse(MealPlanSyncPlugin.matchesSyncBinding(current,"aaaaaaaaaaaaaaa",""));
        assertTrue(MealPlanSyncPlugin.matchesSyncBinding(current,"aaaaaaaaaaaaaaa",null));
        assertTrue(MealPlanSyncPlugin.matchesSyncBinding(null,null,null));
    }
}
