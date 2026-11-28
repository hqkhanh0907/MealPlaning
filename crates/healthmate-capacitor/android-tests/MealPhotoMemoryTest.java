package com.healthmate.ai.sync;
import static org.junit.Assert.*;

import com.getcapacitor.JSObject;
import java.io.*;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class MealPhotoMemoryTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private static final String A = "6a34c6c7-b550-4c35-a169-1f8b0d8fecf9",
                                B = "3bef1dc0-a39f-44f6-8fec-ff4cfd141774";
    @Test
    public void vendorOomPreservesTheAcceptedSourceAndExplicitRetryUsesBoundedDecoder() throws Exception {
        File cache = tmp.newFolder("cache"), priv = tmp.newFolder("private");
        MealPhotoInputs fs = new MealPhotoInputs(cache, priv);
        fs.acceptGallery(A, new ByteArrayInputStream(new byte[] {1, 2, 3}));
        fs.acceptGallery(B, new ByteArrayInputStream(new byte[] {4}));
        AtomicInteger normal = new AtomicInteger(), bounded = new AtomicInteger(), stages = new AtomicInteger();
        MealPhotoDecode.Decoder vendor = call -> {
            normal.incrementAndGet();
            call.reject("Out of memory");
        };
        MealPhotoDecode.Decoder sampled = call -> {
            bounded.incrementAndGet();
            call.resolve(new JSObject().put("base64String", "normalized"));
        };
        MealPhotoDecode.Stager persist = result -> {
            stages.incrementAndGet();
            return new JSObject().put("captureId", A);
        };
        IOException err = assertThrows(
            IOException.class, () -> MealPhotoDecode.run(fs, A, new JSObject(), vendor, sampled, persist));
        assertEquals("photo_low_memory", err.getMessage());
        assertTrue(fs.recoverable(A));
        assertEquals(0, stages.get());
        MealPhotoInputs reopened = new MealPhotoInputs(cache, priv);
        assertArrayEquals(new byte[] {1, 2, 3}, Files.readAllBytes(reopened.accepted(A).toPath()));
        assertEquals(
            A, MealPhotoDecode.run(reopened, A, new JSObject(), vendor, sampled, persist).getString("captureId"));
        assertEquals(1, normal.get());
        assertEquals(1, bounded.get());
        assertEquals(1, stages.get());
        reopened.clean(A);
        assertFalse(reopened.recoverable(A));
        assertTrue(reopened.recoverable(B));
    }
    @Test
    public void invalidInputAndRepeatedMemoryPressureRemainDistinctAndNeverDeleteAnotherCapture()
        throws Exception {
        MealPhotoInputs f = new MealPhotoInputs(tmp.newFolder("cache"), tmp.newFolder("private"));
        f.acceptGallery(A, new ByteArrayInputStream(new byte[] {1}));
        MealPhotoDecode.Stager forbidden = data -> {
            fail("must not stage invalid pixels");
            return null;
        };
        MealPhotoDecode.Decoder broken = c -> c.reject("Unable to process bitmap"), oom = c -> {
            throw new OutOfMemoryError("simulated by decoder");
        };
        assertEquals("photo_invalid",
            assertThrows(
                IOException.class, () -> MealPhotoDecode.run(f, A, new JSObject(), broken, oom, forbidden))
                .getMessage());
        assertTrue(f.recoverable(A));
        assertEquals("photo_low_memory",
            assertThrows(IOException.class, () -> MealPhotoDecode.run(f, A, new JSObject(), oom, oom, forbidden))
                .getMessage());
        assertEquals("photo_low_memory",
            assertThrows(
                IOException.class, () -> MealPhotoDecode.run(f, A, new JSObject(), broken, oom, forbidden))
                .getMessage());
        assertTrue(f.recoverable(A));
        f.clean(A);
        assertFalse(f.recoverable(A));
    }
    @Test
    public void normalSuccessKeepsTheVendorPathAndBoundsRetryDecodeSize() throws Exception {
        MealPhotoInputs f = new MealPhotoInputs(tmp.newFolder("cache"), tmp.newFolder("private"));
        f.acceptGallery(A, new ByteArrayInputStream(new byte[] {1}));
        JSObject image = new JSObject().put("base64String", "normal");
        JSObject value = MealPhotoDecode.run(
            f, A, new JSObject(), c -> c.resolve(image), c -> fail("unexpected fallback"), n -> {
                assertSame(image, n);
                return new JSObject().put("captureId", A);
            });
        assertEquals(A, value.getString("captureId"));
        assertEquals(1, MealPhotoDecode.sample(1024, 32));
        assertEquals(16, MealPhotoDecode.sample(12000, 9000));
        assertEquals(4, MealPhotoDecode.sample(1, 3073));
        assertThrows(IOException.class, () -> MealPhotoDecode.sample(0, 20));
    }
    @Test
    public void discardOnRestoredSlotFreesOnlyAnAlreadyReturnedRequest() throws Exception {
        MealPhotoInputs f = new MealPhotoInputs(tmp.newFolder("cache"), tmp.newFolder("private"));
        AtomicReference<String> restoredSlot = new AtomicReference<>(A);
        f.acceptGallery(A, new ByteArrayInputStream(new byte[] {1, 3}));
        assertThrows(
            IOException.class, () -> MealPlanPhotoPlugin.discardOwned(A, "waiting", f, restoredSlot, () -> {
                throw new IOException("photo_owner_changed");
            }));
        assertEquals(A, restoredSlot.get());
        assertTrue(f.recoverable(A));
        MealPlanPhotoPlugin.discardOwned(A, "waiting", f, restoredSlot, () -> {});
        assertTrue("next capture remains busy after discarding an already returned source",
            restoredSlot.compareAndSet(null, B));
        f.prepareCamera(B);
        MealPlanPhotoPlugin.discardOwned(B, "waiting", f, restoredSlot, () -> {});
        assertEquals("an OS callback can still arrive, so preserve its slot", B, restoredSlot.get());
    }
}
