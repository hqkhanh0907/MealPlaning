package com.healthmate.ai.sync;

import java.io.*;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

final class MealPhotoInputs {
    private final File cameraFiles;
    private final File originalFiles;
    MealPhotoInputs(File cache, File privateDir) {
        cameraFiles = new File(cache, "meal-photo-camera");
        originalFiles = new File(privateDir, "meal-photo-inputs");
    }
    private static String check(String id) throws IOException {
        try {
            UUID parsed = UUID.fromString(id);
            if (parsed.version() == 4 && parsed.toString().equals(id))
                return id;
        } catch (IllegalArgumentException | NullPointerException ignored) {
        }
        throw new IOException("photo_invalid");
    }
    private static void ensure(File dir) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory())
            throw new IOException("photo_storage_error");
    }
    private static void delete(File f) throws IOException {
        if (f.exists() && !f.delete() && f.exists())
            throw new IOException("photo_storage_error");
    }
    private File pending(String id) throws IOException {
        return new File(cameraFiles, check(id) + ".jpg");
    }
    File accepted(String id) throws IOException {
        return new File(originalFiles, check(id) + ".accepted");
    }
    private File partial(String id) throws IOException {
        return new File(originalFiles, check(id) + ".part");
    }
    private File cancelled(String id) throws IOException {
        return new File(originalFiles, check(id) + ".cancel");
    }
    private File cameraState(String id) throws IOException {
        return new File(originalFiles, check(id) + ".camera-state");
    }
    private File decodeAttempt(String id) throws IOException {
        return new File(originalFiles, check(id) + ".decode");
    }
    boolean beginDecode(String id) throws IOException {
        File marker = decodeAttempt(id);
        if (marker.isFile())
            return true;
        try (FileOutputStream out = new FileOutputStream(marker)) {
            out.getFD().sync();
        }
        return false;
    }
    void endDecode(String id) {
        try {
            delete(decodeAttempt(id));
        } catch (IOException postponed) { /* The next retry can still use the bounded decoder. */
        }
    }
    boolean cancelRequested(String id) throws IOException {
        return cancelled(id).isFile();
    }
    boolean incompleteGallery(String id) throws IOException {
        return partial(id).isFile() && !accepted(id).isFile();
    }
    File prepareCamera(String id) throws IOException {
        ensure(cameraFiles);
        ensure(originalFiles);
        File f = pending(id);
        if (accepted(id).exists() || !f.createNewFile())
            throw new IOException("photo_conflict");
        try (FileOutputStream state = new FileOutputStream(cameraState(id))) {
            state.write(0);
            state.getFD().sync();
        }
        return f;
    }
    boolean recoverable(String id) throws IOException {
        if (accepted(id).isFile())
            return true;
        if (!cameraState(id).isFile() || !pending(id).isFile())
            return false;
        try (FileInputStream state = new FileInputStream(cameraState(id))) {
            return state.read() == 1 && pending(id).length() > 0;
        }
    }
    File recoveryFile(String id) throws IOException {
        return accepted(id).isFile() ? accepted(id) : acceptCamera(id);
    }
    void rememberCancel(String id) throws IOException {
        ensure(originalFiles);
        try (FileOutputStream out = new FileOutputStream(cancelled(id))) {
            out.getFD().sync();
        }
    }
    File acceptCamera(String id) throws IOException {
        File target = accepted(id), original = pending(id);
        if (target.isFile())
            return target;
        if (!original.isFile() || original.length() == 0)
            throw new IOException("photo_invalid");
        try (RandomAccessFile state = new RandomAccessFile(cameraState(id), "rw")) {
            state.write(1);
            state.getFD().sync();
        }
        try (RandomAccessFile f = new RandomAccessFile(original, "rw")) {
            f.getFD().sync();
        }
        if (!original.renameTo(target)) {
            try (InputStream stream = new FileInputStream(original)) {
                acceptGallery(id, stream);
            }
            delete(original);
        }
        return target;
    }
    File acceptGallery(String id, InputStream data) throws IOException {
        ensure(originalFiles);
        File target = accepted(id);
        if (target.isFile())
            return target;
        if (data == null)
            throw new IOException("photo_invalid");
        File tmp = partial(id);
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buffer = new byte[32768];
                int n;
                long total = 0;
                while ((n = data.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                    total += n;
                }
                if (total == 0)
                    throw new IOException("photo_invalid");
                out.getFD().sync();
            }
            if (!tmp.renameTo(target))
                throw new IOException("photo_storage_error");
            return target;
        } catch (IOException e) {
            delete(tmp);
            throw e;
        }
    }
    void clean(String id) throws IOException {
        cleanImages(id);
        delete(cancelled(id));
    }
    void cleanImages(String id) throws IOException {
        delete(decodeAttempt(id));
        delete(pending(id));
        delete(partial(id));
        delete(accepted(id));
        delete(cameraState(id));
    }
    Set<String> finishedInputs() throws IOException {
        Set<String> ids = new LinkedHashSet<>();
        String[] names = originalFiles.list();
        if (names == null)
            return ids;
        for (String name : names) {
            int suffix = name.lastIndexOf('.');
            if (suffix <= 0)
                continue;
            if (!name.endsWith(".accepted") && !name.endsWith(".cancel") && !name.endsWith(".part")
                && !name.endsWith(".camera-state") && !name.endsWith(".decode"))
                continue;
            String id = name.substring(0, suffix);
            try {
                ids.add(check(id));
            } catch (IOException ignored) {
            }
        }
        return ids;
    }
}
