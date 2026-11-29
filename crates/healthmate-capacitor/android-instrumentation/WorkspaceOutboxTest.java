package com.healthmate.ai.sync;

import static org.junit.Assert.*;
import android.content.Context;
import android.content.ContextWrapper;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.lang.reflect.Method;
import java.util.UUID;
import net.zetetic.database.sqlcipher.SQLiteDatabase;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class WorkspaceOutboxTest {
    private static final String A="aaaaaaaaaaaaaaa",B="bbbbbbbbbbbbbbb";
    private static String name(String owner){return "healthmate_"+owner;}
    private static JSONObject grant(String owner)throws Exception{return new JSONObject().put("ownerId",owner).put("dbName",name(owner)).put("username",owner).put("fullName","Private outbox fixture");}
    private static void remove(File file){File[] contents=file.listFiles();if(contents!=null)for(File child:contents)remove(child);file.delete();}
    @Test public void frozenRequestsAndConflictSelectionsRemainBoundToTheActiveVaultGeneration() throws Exception {
        Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
        File root=new File(app.getCacheDir(),"workspace-outbox-"+UUID.randomUUID());assertTrue(root.mkdir());
        Context ctx=new ContextWrapper(app){
            @Override public File getNoBackupFilesDir(){return root;}
            @Override public File getDatabasePath(String db){
                if(!db.equals(name(A)+"SQLite.db")&&!db.equals(name(B)+"SQLite.db"))throw new AssertionError(db);
                return new File(root,db);
            }
        };
        try{
            System.loadLibrary("sqlcipher");System.loadLibrary("healthmate_capacitor");
            Method initialize=MealPlanSyncPlugin.class.getDeclaredMethod("initializeDatabaseNative",String.class,String.class,String.class);
            initialize.setAccessible(true);for(String owner:new String[]{A,B})assertEquals(13L,((Long)initialize.invoke(null,root.getPath(),owner,name(owner))).longValue());
            SessionVault vault=new SessionVault(ctx);SessionVault.Session an=vault.replace(grant(A));
            try(SQLiteDatabase wa=SQLiteDatabase.openDatabase(ctx.getDatabasePath(name(A)+"SQLite.db").getPath(),"",null,SQLiteDatabase.OPEN_READWRITE,null);
                SQLiteDatabase wb=SQLiteDatabase.openDatabase(ctx.getDatabasePath(name(B)+"SQLite.db").getPath(),"",null,SQLiteDatabase.OPEN_READWRITE,null);
                WorkspaceStore a=new WorkspaceStore(ctx,an)){
                wa.execSQL("INSERT INTO weight_log(id,date,weight_kg) VALUES('row-a','2026-11-28',61)");
                wb.execSQL("INSERT INTO weight_log(id,date,weight_kg) VALUES('row-b','2026-11-28',72)");
                WorkspaceStore.Pending first=vault.whileCurrent(an,a::prepare);assertNotNull(first);
                wa.execSQL("UPDATE weight_log SET weight_kg=62 WHERE id='row-a'");
                WorkspaceStore.Pending retry=vault.whileCurrent(an,a::prepare);
                assertEquals(first.request().toString(),retry.request().toString());assertEquals(first.version(),retry.version());
                SessionVault.Session binh=vault.replace(grant(B));JSONObject choice=new JSONObject().put("weight_kg","local");
                try{vault.whileCurrent(an,()->{a.prepareResolution(first.id(),8,choice);return null;});fail("stale session");}catch(SessionVault.SessionChanged expected){}
                assertEquals(first.id(),a.state().pending().id());
                try(WorkspaceStore b=new WorkspaceStore(ctx,binh)){
                    assertNull(b.state().pending());WorkspaceStore.Pending theirs=vault.whileCurrent(binh,b::prepare);
                    assertEquals("row-b",theirs.request().getJSONObject("snapshot").getJSONObject("tables").getJSONArray("weight_log").getJSONObject(0).getString("id"));
                }
                SessionVault.Session later=vault.replace(grant(A));
                vault.whileCurrent(later,()->{a.prepareResolution(first.id(),8,choice);return null;});
                WorkspaceStore.Pending updated=a.state().pending();assertNotEquals(first.id(),updated.id());assertFalse(updated.request().has("resolution"));
                assertEquals(62,updated.request().getJSONObject("snapshot").getJSONObject("tables").getJSONArray("weight_log").getJSONObject(0).getDouble("weight_kg"),0);
                vault.whileCurrent(later,()->{a.prepareResolution(updated.id(),9,choice);return null;});
                WorkspaceStore.Pending chosen=a.state().pending();assertNotEquals(updated.id(),chosen.id());
                JSONObject resolution=chosen.request().getJSONObject("resolution");assertEquals(9,resolution.getLong("revision"));assertEquals("local",resolution.getJSONObject("choices").getString("weight_kg"));
                WorkspaceStore.State observed = a.state();
                try {
                    vault.whileCurrent(an, () -> { a.keepLocal(19, observed); return null; });
                    fail("old generation");
                } catch (SessionVault.SessionChanged expected) {}
                assertEquals(chosen.id(), a.state().pending().id());
                wa.execSQL("UPDATE weight_log SET weight_kg=63 WHERE id='row-a'");
                try {
                    vault.whileCurrent(later, () -> { a.keepLocal(19, observed); return null; });
                    fail("changed workspace");
                } catch (WorkspaceStore.Changed expected) {}
                WorkspaceStore.State before = a.state();
                vault.whileCurrent(later, () -> { a.keepLocal(19, before); return null; });
                WorkspaceStore.State after = a.state();
                assertEquals(19, after.revision());
                assertEquals(before.change(), after.change());
                assertEquals(before.clean(), after.clean());
                assertNull(after.pending());
                WorkspaceStore.Pending next = vault.whileCurrent(later, a::prepare);
                assertNotNull(next);
                assertNotEquals(chosen.id(), next.id());
                assertEquals(19, next.request().getLong("baseRevision"));
                assertEquals(63, next.request().getJSONObject("snapshot").getJSONObject("tables")
                    .getJSONArray("weight_log").getJSONObject(0).getDouble("weight_kg"), 0);
                try (WorkspaceStore other = new WorkspaceStore(ctx, binh)) {
                    assertNotNull(other.state().pending());
                    assertEquals(0, other.state().revision());
                }
            }
        }finally{remove(root);}
    }
}
