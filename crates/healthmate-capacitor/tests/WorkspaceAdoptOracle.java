package com.healthmate.ai.sync;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

public final class WorkspaceAdoptOracle {
    public static void main(String[] args) throws Exception {
        if (args[0].equals("native")) System.load(args[1]);
        JSONObject descriptor = new JSONObject().put("schemaVersion", 13)
            .put("tables", new JSONObject(Files.readString(Path.of(args[2]))));
        JSONObject command = new JSONObject(new String(System.in.readAllBytes(), StandardCharsets.UTF_8));
        try (WorkspaceStore store = new WorkspaceStore(args[3], args[4], args[5], new WorkspaceSchema(descriptor))) {
            var expected = new WorkspaceStore.State(command.getLong("expectedRevision"),
                command.getLong("expectedChange"), -20, null);
            try {
                store.adopt(command.getJSONObject("remote"), command.getLong("revision"),
                    expected, command.getBoolean("overwrite"));
                System.out.println("accepted");
            } catch (WorkspaceStore.Changed stale) {
                System.out.println("changed");
            } catch (WorkspaceStore.Incompatible incompatible) {
                System.out.println("incompatible");
            } catch (WorkspaceStore.NotReady missing) {
                System.out.println("not_ready");
            } catch (SessionVault.SessionChanged owner) {
                System.out.println("owner");
            } catch (Exception invalid) {
                System.err.println(invalid);
                System.out.println("error");
            }
        }
    }
}
