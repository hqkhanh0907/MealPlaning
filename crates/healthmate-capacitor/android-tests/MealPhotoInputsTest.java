package com.healthmate.ai.sync;
import static org.junit.Assert.*;

import java.io.*;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class MealPhotoInputsTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private static final String A = "6a34c6c7-b550-4c35-a169-1f8b0d8fecf9",
                                B = "3bef1dc0-a39f-44f6-8fec-ff4cfd141774";
    @Test
    public void confirmedCameraSurvivesRestartOrSqlFailureWithoutDeletingOtherInputs() throws Exception {
        File cache = tmp.newFolder("cache"), privateDir = tmp.newFolder("private");
        MealPhotoInputs files = new MealPhotoInputs(cache, privateDir);
        File ca = files.prepareCamera(A), cb = files.prepareCamera(B);
        Files.write(ca.toPath(), new byte[] {1, 3});
        Files.write(cb.toPath(), new byte[] {2});
        assertFalse(files.recoverable(A));
        File ok = files.acceptCamera(A);
        assertFalse(ca.exists());
        assertTrue(cb.exists());
        try {
            MealPlanPhotoPlugin.stageReceipt(A, new com.getcapacitor.JSObject().put("base64String", "fixture"),
                (id, v) -> { throw new IOException("SQL failure"); });
            fail();
        } catch (IOException expected) {
        }
        MealPhotoInputs reopened = new MealPhotoInputs(cache, privateDir);
        assertTrue(reopened.recoverable(A));
        assertFalse(reopened.recoverable(B));
        assertArrayEquals(new byte[] {1, 3}, Files.readAllBytes(reopened.recoveryFile(A).toPath()));
        reopened.clean(A);
        assertFalse(ok.exists());
        assertTrue(cb.exists());
        reopened.clean(B);
        assertFalse(cb.exists());
    }
    @Test
    public void cancellationAfterDatabaseErrorCanCleanOnlyTheRequestAndRetryItsLedgerTransition()
        throws Exception {
        File cache = tmp.newFolder("cache"), privateDir = tmp.newFolder("private");
        MealPhotoInputs f = new MealPhotoInputs(cache, privateDir);
        File a = f.prepareCamera(A), b = f.prepareCamera(B);
        Files.write(a.toPath(), new byte[] {1});
        Files.write(b.toPath(), new byte[] {2});
        f.rememberCancel(A);
        f.cleanImages(A);
        MealPhotoInputs restored = new MealPhotoInputs(cache, privateDir);
        assertTrue(restored.cancelRequested(A));
        assertTrue(restored.finishedInputs().contains(A));
        assertFalse(a.exists());
        assertTrue(b.exists());
        restored.clean(A);
        assertFalse(restored.cancelRequested(A));
        assertTrue(b.exists());
    }
    @Test
    public void galleryPublishesOnlyFinishedCopyAndNeverOverwritesAnAcceptedRequest() throws Exception {
        MealPhotoInputs f = new MealPhotoInputs(tmp.newFolder("cache"), tmp.newFolder("private"));
        assertThrows(IOException.class, () -> f.acceptGallery(A, new InputStream() {
            public int read() throws IOException {
                throw new IOException("interrupted");
            }
        }));
        assertFalse(f.accepted(A).isFile());
        f.acceptGallery(A, new ByteArrayInputStream(new byte[] {4, 5}));
        f.acceptGallery(A, new ByteArrayInputStream(new byte[] {8, 9}));
        assertArrayEquals(new byte[] {4, 5}, Files.readAllBytes(f.accepted(A).toPath()));
        assertThrows(IOException.class, () -> f.clean("../escape"));
        f.rememberCancel(A);
        assertTrue(f.cancelRequested(A));
        f.clean(A);
        assertFalse(f.cancelRequested(A));
    }
}
