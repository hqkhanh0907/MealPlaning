package com.healthmate.ai.sync;

import static org.junit.Assert.*;

import com.getcapacitor.JSObject;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class PhotoCaptureReceiptTest {
    @Test
    public void restoredResultContainsOnlyTheOriginalIdAfterPrivateStaging() throws Exception {
        JSObject normalized = new JSObject()
                                  .put("base64String", "private-fixture")
                                  .put("exif", "private-exif")
                                  .put("format", "jpeg");
        List<String> persisted = new ArrayList<>();
        JSObject delivered = MealPlanPhotoPlugin.stageReceipt("capture-from-An", normalized, (id, data) -> {
            persisted.add(id);
            assertEquals("private-fixture", data);
        });
        assertEquals(List.of("capture-from-An"), persisted);
        assertEquals(1, delivered.length());
        assertEquals("capture-from-An", delivered.getString("captureId"));
        assertFalse(delivered.has("base64String"));
        assertFalse(delivered.has("exif"));
    }
    @Test
    public void persistenceFailureCannotProduceASuccessReceipt() {
        assertThrows(IOException.class,
            ()
                -> MealPlanPhotoPlugin.stageReceipt("capture", new JSObject().put("base64String", "image"),
                    (id, data) -> { throw new IOException("fixture write failure"); }));
    }
}
