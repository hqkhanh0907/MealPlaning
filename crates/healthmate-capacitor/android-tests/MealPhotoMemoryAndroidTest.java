package com.healthmate.ai.sync;
import static org.junit.Assert.*;

import android.app.Instrumentation;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.os.Bundle;
import android.util.Base64;
import android.media.ExifInterface;
import com.getcapacitor.JSObject;
import java.io.*;
import java.lang.reflect.Field;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.*;

public class MealPhotoMemoryAndroidTest {
    private Context context;
    private File dir;
    private MealPhotoInputs inputs;
    private static final String ID = "ca8f85fe-5752-435d-ab84-9296b549063a";
    @Before
    public void create() throws Exception {
        Assume.assumeTrue("Dalvik".equals(System.getProperty("java.vm.name")));
        Instrumentation test =
            (Instrumentation) Class.forName("androidx.test.platform.app.InstrumentationRegistry")
                .getMethod("getInstrumentation")
                .invoke(null);
        context = test.getTargetContext();
        dir = new File(context.getCacheDir(), "photo-memory-test-" + UUID.randomUUID());
        assertTrue(dir.mkdir());
        File cache = new File(dir, "cache");
        File priv = new File(dir, "private");
        inputs = new MealPhotoInputs(cache, priv);
    }
    @After
    public void remove() {
        if (dir != null)
            remove(dir);
    }
    private void remove(File file) {
        File[] children = file.listFiles();
        if (children != null)
            for (File child : children) remove(child);
        file.delete();
    }
    @Test
    public void realBitmapRetryKeepsExifOrientationAndNeverExceeds1024Pixels() throws Exception {
        File source = new File(dir, "source.jpg");
        Bitmap original = Bitmap.createBitmap(3200, 1600, Bitmap.Config.ARGB_8888);
        try (FileOutputStream out = new FileOutputStream(source)) {
            Canvas canvas = new Canvas(original);
            canvas.drawColor(Color.RED);
            Paint paint = new Paint();
            paint.setColor(Color.GREEN);
            canvas.drawRect(1600, 0, 3200, 1600, paint);
            assertTrue(original.compress(Bitmap.CompressFormat.JPEG, 90, out));
        } finally {
            original.recycle();
        }
        ExifInterface exif = new ExifInterface(source.getPath());
        exif.setAttribute(ExifInterface.TAG_ORIENTATION, String.valueOf(ExifInterface.ORIENTATION_ROTATE_90));
        exif.saveAttributes();
        try (InputStream in = new FileInputStream(source)) {
            inputs.acceptGallery(ID, in);
        }
        MealPhotoDecode.Decoder bounded = call -> MealPhotoDecode.bounded(context, inputs.accepted(ID), call);
        MealPhotoDecode.Stager check = photo -> {
            byte[] encoded = Base64.decode(photo.getString("base64String"), Base64.NO_WRAP);
            assertEquals("jpeg", photo.getString("format"));
            Bitmap recovered = BitmapFactory.decodeByteArray(encoded, 0, encoded.length);
            assertNotNull(recovered);
            try {
                assertEquals(400, recovered.getWidth());
                assertEquals(800, recovered.getHeight());
                int top = recovered.getPixel(180, 160), bottom = recovered.getPixel(180, 650);
                assertTrue(Color.red(top) > Color.green(top));
                assertTrue(Color.green(bottom) > Color.red(bottom));
            } finally {
                recovered.recycle();
            }
            return new JSObject().put("captureId", ID);
        };
        assertEquals("photo_low_memory",
            assertThrows(IOException.class,
                ()
                    -> MealPhotoDecode.run(
                        inputs, ID, new JSObject(), c -> c.reject("Out of memory"), bounded, check))
                .getMessage());
        assertTrue(inputs.recoverable(ID));
        JSObject receipt =
            MealPhotoDecode.run(inputs, ID, new JSObject(), c -> fail("retried full-size bitmap"), bounded, check);
        assertEquals(1, receipt.length());
        assertEquals(ID, receipt.getString("captureId"));
    }
    @Test
    public void explicitlyDiscardedReturnedInputReleasesActualRestoredActivitySlot() throws Exception {
        MealPlanPhotoPlugin plugin = new MealPlanPhotoPlugin();
        Bundle saved = new Bundle();
        saved.putString("healthmateCapture", ID);
        plugin.restoreState(saved);
        Field field = MealPlanPhotoPlugin.class.getDeclaredField("live");
        field.setAccessible(true);
        @SuppressWarnings("unchecked") AtomicReference<String> slot = (AtomicReference<String>) field.get(plugin);
        assertEquals(ID, slot.get());
        try (InputStream in = new ByteArrayInputStream(new byte[] {1, 2})) {
            inputs.acceptGallery(ID, in);
        }
        MealPlanPhotoPlugin.discardOwned(ID, "waiting", inputs, slot, () -> {});
        assertNull(slot.get());
        assertFalse(inputs.recoverable(ID));
    }
}
