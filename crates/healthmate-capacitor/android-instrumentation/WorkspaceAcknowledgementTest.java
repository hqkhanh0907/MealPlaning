package com.healthmate.ai.sync;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.ContextWrapper;
import android.database.Cursor;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import net.zetetic.database.sqlcipher.SQLiteDatabase;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class WorkspaceAcknowledgementTest {
    @Test public void replaysLostAcknowledgementAndMergesLaterEditsInsideTheWorkspaceTransaction() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File dir = new File(app.getCacheDir(), "workspace-ack-" + UUID.randomUUID());
        assertTrue(dir.mkdir());
        String database = "healthmate_aaaaaaaaaaaaaaa";
        File file = new File(dir, database + "SQLite.db");
        Context isolated = new ContextWrapper(app) {
            @Override public File getDatabasePath(String name) {
                if (!name.equals(file.getName())) throw new AssertionError(name);
                return file;
            }
        };
        WorkspaceSchema schema = new WorkspaceSchema(app);
        SessionVault.Session actor = new SessionVault.Session(new JSONObject().put("ownerId", "aaaaaaaaaaaaaaa").put("dbName", database));
        System.loadLibrary("sqlcipher");
        try (SQLiteDatabase writer = SQLiteDatabase.openDatabase(file.getPath(), "", null,
                SQLiteDatabase.OPEN_READWRITE | SQLiteDatabase.CREATE_IF_NECESSARY, null)) {
            for (WorkspaceSchema.Table table : schema.tables) {
                List<String> columns = new ArrayList<>();
                for (String column : table.columns()) {
                    columns.add(quote(column) + (column.equals(table.key()) ? " TEXT PRIMARY KEY" : ""));
                }
                writer.execSQL("CREATE TABLE " + quote(table.name()) + "(" + String.join(",", columns) + ")");
            }
            writer.setVersion(schema.version);
            writer.execSQL("CREATE TABLE sync_workspace(id INTEGER PRIMARY KEY,revision INTEGER,change_version INTEGER,clean_version INTEGER,pending TEXT,pending_version INTEGER)");
            writer.execSQL("INSERT INTO sync_workspace VALUES(1,0,0,0,NULL,NULL)");
            for (String action : new String[]{"INSERT", "UPDATE", "DELETE"}) {
                writer.execSQL("CREATE TRIGGER changed_" + action + " AFTER " + action
                    + " ON weight_log BEGIN UPDATE sync_workspace SET change_version=change_version+1 WHERE id=1; END");
            }
            writer.execSQL("INSERT INTO weight_log(id,weight_kg,date) VALUES('on-phone',60,'2026-11-27'),('on-server',70,'2026-11-28')");
            String request;
            long version;
            try (WorkspaceStore beforeRestart = new WorkspaceStore(isolated, actor)) {
                WorkspaceStore.Pending sent = beforeRestart.prepare();
                request = sent.request().toString();
                version = sent.version();
            }
            writer.execSQL("UPDATE weight_log SET weight_kg=61 WHERE id='on-phone'");
            writer.execSQL("INSERT INTO weight_log(id,weight_kg,date) VALUES('after-send',62,'2026-11-29')");
            try (WorkspaceStore store = new WorkspaceStore(isolated, actor)) {
                WorkspaceStore.Pending retry = store.prepare();
                assertEquals(request, retry.request().toString());
                assertEquals(version, retry.version());
                JSONObject base = retry.request().getJSONObject("snapshot");
                JSONObject remote = new JSONObject(base.toString());
                row(remote, "on-server").put("weight_kg", 71);
                assertEquals(71.0, row(SnapshotMerge.mergeThroughNative(schema, base, base, remote), "on-server").getDouble("weight_kg"), 0);
                store.acknowledge(retry, 8, remote);
                WorkspaceStore.State saved = store.state();
                assertEquals(8, saved.revision());
                assertEquals(version, saved.clean());
                assertTrue(saved.dirty());
                assertNull(saved.pending());
                assertEquals(61.0, weight(writer,"on-phone"), 0);
                assertEquals(71.0, weight(writer,"on-server"), 0);
                assertEquals(62.0, weight(writer,"after-send"), 0);

                WorkspaceStore.Pending next = store.prepare();
                assertNotEquals(retry.id(), next.id());
                assertEquals(8, next.request().getLong("baseRevision"));
                assertEquals(71.0, row(next.request().getJSONObject("snapshot"),"on-server").getDouble("weight_kg"),0);
                writer.execSQL("UPDATE weight_log SET weight_kg=63 WHERE id='after-send'");
                JSONObject incompatible = new JSONObject(next.request().getJSONObject("snapshot").toString());
                row(incompatible, "after-send").put("weight_kg",64);
                try {
                    store.acknowledge(next,9,incompatible);
                    fail("Conflicting local edit must keep the pending operation.");
                } catch (SnapshotMerge.Conflict expected) {
                    assertEquals(next.id(),store.state().pending().id());
                    assertEquals(8,store.state().revision());
                    assertEquals(63.0,weight(writer,"after-send"),0);
                }
            }
        } finally {
            File[] files = dir.listFiles();
            if (files != null) for (File child : files) assertTrue(child.delete());
            assertTrue(dir.delete());
        }
    }

    private static String quote(String value) { return "\"" + value.replace("\"", "\"\"") + "\""; }

    private static JSONObject row(JSONObject snapshot, String id) throws Exception {
        JSONArray rows=snapshot.getJSONObject("tables").getJSONArray("weight_log");
        for (int i=0;i<rows.length();i++) {
            JSONObject row=rows.getJSONObject(i);
            if (id.equals(row.getString("id"))) return row;
        }
        throw new AssertionError("Missing weight row: " + id);
    }

    private static double weight(SQLiteDatabase db, String id) {
        try (Cursor rows = db.rawQuery("SELECT weight_kg FROM weight_log WHERE id=?", new String[]{id})) {
            assertTrue(rows.moveToFirst());
            return rows.getDouble(0);
        }
    }
}
