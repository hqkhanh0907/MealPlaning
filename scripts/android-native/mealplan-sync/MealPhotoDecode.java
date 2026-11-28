package com.healthmate.ai.sync;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;
import com.capacitorjs.plugins.camera.ImageUtils;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;

final class MealPhotoDecode {
    private static final int MAX_EDGE = 1024;
    interface Decoder {
        void decode(PluginCall call) throws Exception;
    }
    interface Stager {
        JSObject store(JSObject normalized) throws Exception;
    }

    static int sample(int width, int height) throws IOException {
        if (width <= 0 || height <= 0)
            throw new IOException("photo_invalid");
        long edge = Math.max(width, height);
        int factor = 1;
        while ((edge + factor - 1) / factor > MAX_EDGE) factor *= 2;
        return factor;
    }

    static JSObject run(MealPhotoInputs files, String id, JSObject options, Decoder vendor, Decoder bounded,
        Stager stage) throws Exception {
        final class Normalized extends PluginCall {
            JSObject receipt;
            Exception failure;
            Normalized() {
                super(null, "MealPlanPhoto", PluginCall.CALLBACK_ID_DANGLING, "normalize", options);
            }
            @Override
            public void resolve(JSObject photo) {
                try {
                    receipt = stage.store(photo);
                } catch (Exception e) {
                    failure = e;
                }
            }
            @Override
            public void reject(String message, String code, Exception ex, JSObject data) {
                failure = new IOException(
                    "Out of memory".equalsIgnoreCase(message) ? "photo_low_memory" : "photo_invalid");
            }
        }
        // A killed decode leaves its marker and source for a bounded, owner-authorized retry.
        boolean retry = files.beginDecode(id);
        try {
            Normalized output = new Normalized();
            (retry ? bounded : vendor).decode(output);
            if (output.failure != null)
                throw output.failure;
            if (output.receipt == null)
                throw new IOException("photo_storage_error");
            files.endDecode(id);
            return output.receipt;
        } catch (OutOfMemoryError pressure) {
            throw new IOException("photo_low_memory");
        } catch (Exception error) {
            if (!"photo_low_memory".equals(error.getMessage()))
                files.endDecode(id);
            throw error;
        }
    }

    static void bounded(Context context, File input, PluginCall output) throws IOException {
        BitmapFactory.Options header = new BitmapFactory.Options();
        header.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(input.getAbsolutePath(), header);
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample(header.outWidth, header.outHeight);
        opts.inScaled = false;
        Bitmap bitmap = BitmapFactory.decodeFile(input.getAbsolutePath(), opts);
        if (bitmap == null)
            throw new IOException("photo_invalid");
        try {
            Uri uri = Uri.fromFile(input);
            Bitmap rotated =
                ImageUtils.correctOrientation(context, bitmap, uri, ImageUtils.getExifData(context, bitmap, uri));
            if (rotated != bitmap) {
                bitmap.recycle();
                bitmap = rotated;
            }
            Bitmap resized = ImageUtils.resize(bitmap, MAX_EDGE, MAX_EDGE);
            if (resized != bitmap) {
                bitmap.recycle();
                bitmap = resized;
            }
            ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 85, jpeg))
                throw new IOException("photo_storage_error");
            output.resolve(new JSObject()
                    .put("format", "jpeg")
                    .put("base64String", Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP)));
        } finally {
            bitmap.recycle();
        }
    }
}
