package com.healthmate.ai.sync;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia;
import androidx.core.content.FileProvider;
import com.capacitorjs.plugins.camera.LegacyCameraFlow;
import com.capacitorjs.plugins.camera.PermissionHelper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import kotlin.Unit;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "MealPlanPhoto",
    permissions =
    {
        @Permission(strings = {Manifest.permission.CAMERA}, alias = "camera")
        , @Permission(strings = {}, alias = "photos"),
            @Permission(
                strings = {Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE},
                alias = "saveGallery"),
            @Permission(strings = {Manifest.permission.READ_EXTERNAL_STORAGE}, alias = "readExternalStorage")
    })
public final class MealPlanPhotoPlugin extends Plugin {
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private final AtomicReference<String> live = new AtomicReference<>();
    private static final Set<String> copying = ConcurrentHashMap.newKeySet();
    private PermissionHelper permissions;
    private MealPhotoInputs inputs;
    private LegacyCameraFlow camera;
    private SessionVault vault;

    private static native byte[] photoNative(
        String root, String dbDir, String identity, String request, byte[] bytes) throws IOException;

    @Override
    public void load() {
        vault = new SessionVault(getContext());
        inputs = new MealPhotoInputs(getContext().getCacheDir(), getContext().getNoBackupFilesDir());
        permissions = new PermissionHelper(this::isPermissionDeclared, this::getPermissionState,
            (alias, call, name)
                -> {
                requestPermissionForAlias(alias, call, name);
                return Unit.INSTANCE;
            },
            (aliases, call, name) -> {
                requestPermissionForAliases(aliases, call, name);
                return Unit.INSTANCE;
            });
        camera = new LegacyCameraFlow(
            getContext(), getActivity(), getBridge(), getAppId(), permissions, this::handOff) {
            @Override
            public void openPhotos(PluginCall call) {
                // The upstream single-photo launcher closes over its call and cannot recover that call after
                // process death.
                PickVisualMedia picker = new PickVisualMedia();
                PickVisualMediaRequest options =
                    new PickVisualMediaRequest.Builder().setMediaType(PickVisualMedia.ImageOnly.INSTANCE).build();
                handOff(call, picker.createIntent(getContext(), options), "pickedImage");
            }
        };
    }
    private void handOff(PluginCall call, Intent intent, String callback) {
        PhotoCall pending = wrapped(call);
        if (callback.equals("processCameraImage")) {
            try {
                bindCameraOutput(pending.id, intent);
            } catch (Exception error) {
                pending.reject("Could not create the photo output");
                return;
            }
        }
        IO.execute(() -> {
            try {
                SessionVault.Session expected = vault.read();
                if (expected == null)
                    throw new IOException("photo_owner_changed");
                execute(expected, op("launch", pending.id), null);
                getActivity().runOnUiThread(() -> {
                    try {
                        vault.whileCurrent(expected, () -> {
                            SessionVault.Session current = vault.read();
                            if (!current.dbName.equals(expected.dbName) || !current.reason.equals(expected.reason)
                                || "session_revoked".equals(current.reason))
                                throw new IOException("photo_owner_changed");
                            startActivityForResult(pending, intent, callback);
                            return null;
                        });
                    } catch (Exception unavailable) {
                        pending.reject("Could not open the photo application");
                    }
                });
            } catch (Exception | LinkageError unavailable) {
                pending.reject("Could not open the photo application");
            }
        });
    }

    private void bindCameraOutput(String id, Intent intent) throws IOException {
        Bundle state = new Bundle();
        camera.onSaveInstanceState(state);
        String path = state.getString("cameraImageFileSavePath");
        File directory = getActivity().getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        if (path == null || directory == null)
            throw new IOException("photo_invalid");
        File vendor = new File(path).getCanonicalFile();
        String authority = getAppId() + ".fileprovider";
        if (!directory.getCanonicalFile().equals(vendor.getParentFile()) || !vendor.getName().startsWith("JPEG_")
            || !vendor.isFile() || vendor.length() != 0
            || !FileProvider.getUriForFile(getContext(), authority, vendor)
                .equals(intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT)))
            throw new IOException("photo_invalid");
        try {
            Uri output = FileProvider.getUriForFile(getContext(), authority, inputs.prepareCamera(id));
            intent.putExtra(MediaStore.EXTRA_OUTPUT, output);
            intent.setClipData(ClipData.newRawUri("Meal photo", output));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } finally {
            if (!vendor.delete() && vendor.exists())
                throw new IOException("photo_storage_error");
        }
    }

    @Override
    protected Bundle saveInstanceState() {
        Bundle state = super.saveInstanceState();
        if (state != null) {
            state.putString("healthmateCapture", live.get());
        }
        return state;
    }
    @Override
    protected void restoreState(Bundle state) {
        super.restoreState(state);
        live.set(state.getString("healthmateCapture"));
    }
    @Override
    protected void handleOnDestroy() {
        camera.onDestroy();
        super.handleOnDestroy();
    }

    @PermissionCallback
    private void cameraPermissionsCallback(PluginCall call) {
        camera.handleCameraPermissionsCallback(wrapped(call));
    }
    @ActivityCallback
    private void processCameraImage(PluginCall call, ActivityResult result) {
        if (call == null)
            return;
        PhotoCall pending = wrapped(call);
        if (result.getResultCode() != Activity.RESULT_OK) {
            pending.reject("User cancelled photos app");
            return;
        }
        try {
            pending.accepted(inputs.acceptCamera(pending.id));
        } catch (IOException error) {
            if ("photo_invalid".equals(error.getMessage()))
                pending.reject("Could not receive the camera photo");
            else
                pending.storageFailure(error);
        }
    }
    @ActivityCallback
    private void pickedImage(PluginCall call, ActivityResult result) {
        if (call == null)
            return;
        PhotoCall pending = wrapped(call);
        if (result.getResultCode() != Activity.RESULT_OK) {
            pending.reject("User cancelled photos app");
            return;
        }
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (uri == null) {
            pending.reject("User cancelled photos app");
            return;
        }
        copying.add(pending.id);
        try (InputStream source = getContext().getContentResolver().openInputStream(uri)) {
            pending.accepted(inputs.acceptGallery(pending.id, source));
        } catch (Exception failure) {
            pending.reject("Could not receive the selected photo");
        } finally {
            copying.remove(pending.id);
        }
    }

    private byte[] execute(SessionVault.Session session, JSONObject command, byte[] bytes) throws Exception {
        System.loadLibrary("sqlcipher");
        System.loadLibrary("healthmate_capacitor");
        JSONObject identity = new JSONObject();
        if (session != null)
            identity.put("owner", session.ownerId)
                .put("db", session.dbName)
                .put("generation", session.generation)
                .put("reason", session.reason);
        return photoNative(getContext().getNoBackupFilesDir().getAbsolutePath(),
            getContext().getDatabasePath("healthmateSQLite.db").getParent(), identity.toString(),
            command.toString(), bytes);
    }
    private static JSONObject op(String name, String id) throws Exception {
        return new JSONObject().put("op", name).put("captureId", id);
    }
    private static void reject(PluginCall call, Throwable error) {
        String text = error.getMessage();
        String code = error instanceof SessionVault.SessionChanged ? "photo_owner_changed"
            : error instanceof LinkageError                        ? "photo_native_unavailable"
            : text != null && text.matches("photo_[a-z_]+")        ? text
                                                                   : "photo_storage_error";
        String message = switch (code) {
            case "photo_low_memory" -> "Chưa đủ bộ nhớ để xử lý ảnh. Bạn có thể thử lại hoặc bỏ ảnh.";
            case "photo_invalid" -> "Không đọc được dữ liệu ảnh.";
            default -> "Photo request unavailable";
        };
        call.reject(message, code);
    }
    private interface Operation {
        void run(SessionVault.Session current) throws Exception;
    }
    private void guarded(PluginCall call, Operation action) {
        try {
            String owner = call.getString("ownerId", "");
            SessionVault.Session expected = vault.read();
            if (expected == null || expected.generation.isEmpty() || !expected.ownerId.equals(owner))
                throw new IOException("photo_owner_changed");
            IO.execute(() -> {
                try {
                    vault.whileCurrent(expected, () -> {
                        SessionVault.Session current = vault.read();
                        if (!expected.dbName.equals(current.dbName) || !expected.reason.equals(current.reason))
                            throw new IOException("photo_owner_changed");
                        if ("session_revoked".equals(current.reason))
                            throw new IOException("photo_session_revoked");
                        action.run(current);
                        return null;
                    });
                } catch (Exception | LinkageError error) {
                    reject(call, error);
                }
            });
        } catch (Exception error) {
            reject(call, error);
        }
    }
    @PluginMethod
    public void capture(PluginCall call) {
        if (call.getData().length() != 3) {
            call.reject("Invalid photo context", "photo_invalid");
            return;
        }
        guarded(call, session -> {
            String id = UUID.randomUUID().toString();
            if (!live.compareAndSet(null, id))
                throw new IOException("photo_busy");
            try {
                execute(session,
                    op("begin", id)
                        .put("date", call.getString("date"))
                        .put("mealType", call.getString("mealType")),
                    null);
                cameraOptions(call.getData(), id);
                PhotoCall pending = wrapped(call);
                getActivity().runOnUiThread(() -> {
                    try {
                        vault.requireCurrent(session);
                        camera.getPhoto(pending);
                    } catch (Exception error) {
                        pending.reject("Could not open camera");
                    }
                });
            } catch (Exception | LinkageError error) {
                live.compareAndSet(id, null);
                throw error;
            }
        });
    }
    private static JSObject cameraOptions(JSObject data, String id) {
        data.put("captureId", id)
            .put("quality", 85)
            .put("width", 1024)
            .put("height", 1024)
            .put("allowEditing", false)
            .put("source", "PROMPT")
            .put("resultType", "base64")
            .put("saveToGallery", false)
            .put("correctOrientation", true)
            .put("promptLabelHeader", "Ảnh món ăn")
            .put("promptLabelPhoto", "Chọn từ thư viện")
            .put("promptLabelPicture", "Chụp ảnh")
            .put("promptLabelCancel", "Hủy");
        return data;
    }
    @PluginMethod
    public void pending(PluginCall call) {
        guarded(call, s -> {
            retryCleanup();
            byte[] json = execute(s, op("list", null), null);
            JSObject reply = new JSObject(new String(json, StandardCharsets.UTF_8));
            JSONArray rows = reply.getJSONArray("items");
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                String id = row.getString("captureId");
                if ("waiting".equals(row.getString("state")) && inputs.recoverable(id)
                    && !inputs.cancelRequested(id))
                    row.put("state", "ready");
            }
            call.resolve(reply);
        });
    }
    @PluginMethod
    public void read(PluginCall call) {
        guarded(call, s -> {
            String id = call.getString("captureId");
            JSObject meta = new JSObject(new String(execute(s, op("metadata", id), null), StandardCharsets.UTF_8));
            boolean explicit = Boolean.TRUE.equals(call.getBoolean("confirmSameOwner"));
            if ("waiting".equals(meta.getString("state")) && inputs.recoverable(id)) {
                if (inputs.cancelRequested(id))
                    throw new IOException("photo_not_ready");
                if (meta.getBoolean("requiresConfirmation", false) && !explicit)
                    throw new IOException("photo_confirmation_required");
                normalizeAccepted(id, inputs.recoveryFile(id));
            }
            byte[] bytes = execute(s,
                op("image", id).put("confirmSameOwner", Boolean.TRUE.equals(call.getBoolean("confirmSameOwner"))),
                null);
            JSObject result =
                new JSObject(new String(execute(s, op("metadata", id), null), StandardCharsets.UTF_8));
            result.put("image",
                new JSObject()
                    .put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    .put("mimeType", result.getString("mimeType")));
            releaseLive(id);
            call.resolve(result);
        });
    }
    @PluginMethod
    public void discard(PluginCall call) {
        guarded(call, s -> {
            String id = call.getString("captureId");
            JSObject meta = new JSObject(new String(execute(s, op("metadata", id), null), StandardCharsets.UTF_8));
            discardOwned(id, meta.getString("state"), inputs, live, () -> execute(s, op("discard", id), null));
            call.resolve();
        });
    }
    interface Discard {
        void commit() throws Exception;
    }
    static void discardOwned(String id, String state, MealPhotoInputs files, AtomicReference<String> slot,
        Discard discard) throws Exception {
        boolean alreadyReturned = "ready".equals(state) || "saved".equals(state) || files.recoverable(id);
        discard.commit();
        if (alreadyReturned) {
            String current = slot.get();
            if (id.equals(current))
                slot.compareAndSet(current, null);
        }
        try {
            files.clean(id);
        } catch (IOException postponed) {
            android.util.Log.w("MealPlanPhoto", "Private photo cleanup deferred");
        }
    }
    @PluginMethod
    public void save(PluginCall call) {
        guarded(call, s -> {
            JSONObject cmd =
                op("save", call.getString("captureId"))
                    .put("mealType", call.getString("mealType"))
                    .put("portions", call.getArray("portions"))
                    .put("confirmSameOwner", Boolean.TRUE.equals(call.getBoolean("confirmSameOwner")));
            schedule(s, true);
            execute(s, cmd, null);
            cleanLater(call.getString("captureId"));
            schedule(s, false);
            call.resolve();
        });
    }
    private void schedule(SessionVault.Session s, boolean guard) {
        try {
            new SyncSchedule(getContext()).enqueue(s, guard);
        } catch (Exception | LinkageError unavailable) {
            android.util.Log.w("MealPlanPhoto", "Sync enqueue unavailable");
        }
    }
    private PhotoCall wrapped(PluginCall call) {
        return call instanceof PhotoCall existing ? existing : new PhotoCall(call);
    }
    private void cleanLater(String id) {
        try {
            inputs.clean(id);
        } catch (IOException postponed) {
            android.util.Log.w("MealPlanPhoto", "Private photo cleanup deferred");
        }
    }
    private void closeWithoutImage(String id) throws Exception {
        try {
            execute(null, op("cancel", id), null);
        } catch (Exception | LinkageError unavailable) {
            inputs.rememberCancel(id);
            inputs.cleanImages(id);
            throw unavailable;
        }
        cleanLater(id);
    }
    private void retryCleanup() {
        try {
            for (String id : inputs.finishedInputs()) {
                try {
                    if (inputs.cancelRequested(id) || (inputs.incompleteGallery(id) && !copying.contains(id)))
                        closeWithoutImage(id);
                    else if ("true".equals(
                                 new String(execute(null, op("cleanable", id), null), StandardCharsets.UTF_8)))
                        cleanLater(id);
                } catch (Exception | LinkageError unavailable) {
                    android.util.Log.w("MealPlanPhoto", "Private photo cleanup deferred");
                }
            }
        } catch (IOException unavailable) {
            android.util.Log.w("MealPlanPhoto", "Private input directory unavailable");
        }
    }

    private JSObject normalizedReceipt(String id, JSObject data) throws Exception {
        JSObject receipt = stageReceipt(
            id, data, (key, encoded) -> execute(null, op("stage", key), Base64.decode(encoded, Base64.DEFAULT)));
        cleanLater(id);
        return receipt;
    }
    private JSObject normalizeAccepted(String id, File input) throws Exception {
        JSObject options = cameraOptions(new JSObject(), id);
        return MealPhotoDecode.run(inputs, id, options, output -> {
            LegacyCameraFlow decoder = new LegacyCameraFlow(
                getContext(), getActivity(), getBridge(), getAppId(), permissions, this::handOff);
            decoder.processPickedImage(
                output, new ActivityResult(Activity.RESULT_OK, new Intent().setData(Uri.fromFile(input))));
        }, output -> MealPhotoDecode.bounded(getContext(), input, output), photo -> normalizedReceipt(id, photo));
    }
    interface PrivateStager {
        void persist(String id, String encoded) throws Exception;
    }
    static JSObject stageReceipt(String id, JSObject normalized, PrivateStager stager) throws Exception {
        String encoded = normalized.getString("base64String");
        if (encoded == null || encoded.isEmpty() || encoded.length() > ((8 * 1024 * 1024 + 2) / 3) * 4)
            throw new IOException("photo_invalid");
        stager.persist(id, encoded);
        return new JSObject().put("captureId", id);
    }
    private final class PhotoCall extends PluginCall {
        private final PluginCall source;
        private final String id;
        private final AtomicBoolean finished = new AtomicBoolean();
        PhotoCall(PluginCall source) {
            super(null, source.getPluginId(), source.getCallbackId(), source.getMethodName(), source.getData());
            this.source = source;
            id = source.getString("captureId", "");
        }
        @Override
        public void resolve(JSObject photo) {
            if (!finished.compareAndSet(false, true))
                return;
            try {
                source.resolve(normalizedReceipt(id, photo));
            } catch (Exception | LinkageError error) {
                MealPlanPhotoPlugin.reject(source, error);
            } finally {
                releaseLive(id);
            }
        }
        void accepted(File durable) {
            if (!finished.compareAndSet(false, true))
                return;
            IO.execute(() -> {
                try {
                    source.resolve(normalizeAccepted(id, durable));
                } catch (Exception | LinkageError error) {
                    MealPlanPhotoPlugin.reject(source, error);
                } finally {
                    releaseLive(id);
                }
            });
        }
        void storageFailure(Exception failure) {
            if (finished.compareAndSet(false, true)) {
                releaseLive(id);
                MealPlanPhotoPlugin.reject(source, failure);
            }
        }
        @Override
        public void reject(String message, String code, Exception ex, JSObject data) {
            if (!finished.compareAndSet(false, true))
                return;
            try {
                inputs.rememberCancel(id);
            } catch (IOException unavailable) {
                try {
                    closeWithoutImage(id);
                } catch (Exception | LinkageError bothFailed) {
                    releaseLive(id);
                    MealPlanPhotoPlugin.reject(source, bothFailed);
                    return;
                }
            }
            IO.execute(() -> {
                boolean cancelled =
                    message != null && message.toLowerCase(java.util.Locale.ROOT).contains("cancel");
                try {
                    closeWithoutImage(id);
                } catch (Exception | LinkageError error) {
                    MealPlanPhotoPlugin.reject(source, error);
                    releaseLive(id);
                    return;
                }
                releaseLive(id);
                source.reject(cancelled ? "User cancelled photos app" : "Could not obtain the meal photo",
                    cancelled ? "photo_cancelled" : "photo_capture_failed");
            });
        }
    }
    private void releaseLive(String id) {
        String current = live.get();
        if (id.equals(current))
            live.compareAndSet(current, null);
    }
}
