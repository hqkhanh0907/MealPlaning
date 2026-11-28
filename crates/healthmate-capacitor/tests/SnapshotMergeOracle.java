package com.healthmate.ai.sync;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class SnapshotMergeOracle {
    private static JSONObject snapshot(WorkspaceSchema schema, JSONObject test, String side, int index) throws JSONException {
        JSONArray versions = test.optJSONArray("versions");
        JSONArray omitted = test.optJSONArray("omit");
        JSONObject contents = test.getJSONObject(side);
        JSONObject tables = new JSONObject();
        for (WorkspaceSchema.Table table : schema.tables) {
            boolean include = true;
            if (omitted != null) {
                JSONArray names = omitted.getJSONArray(index);
                for (int i = 0; i < names.length(); i++) if (names.getString(i).equals(table.name())) include = false;
            }
            if (include) tables.put(table.name(), contents.has(table.name()) ? contents.get(table.name()) : new JSONArray());
        }
        return new JSONObject().put("schemaVersion", versions == null ? schema.version : versions.get(index)).put("tables", tables);
    }

    public static void main(String[] args) throws Exception {
        JSONObject defs = new JSONObject(Files.readString(Path.of(args[0])));
        WorkspaceSchema schema = new WorkspaceSchema(new JSONObject().put("schemaVersion", 13).put("tables", defs));
        JSONArray cases = new JSONArray(Files.readString(Path.of(args[1])));
        JSONArray results = new JSONArray();
        for (int i = 0; i < cases.length(); i++) {
            JSONObject test = cases.getJSONObject(i);
            JSONObject base = snapshot(schema, test, "base", 0);
            JSONObject local = snapshot(schema, test, "local", 1);
            JSONObject remote = snapshot(schema, test, "server", 2);
            String inputs = base.toString() + local.toString() + remote.toString();
            JSONObject result = new JSONObject().put("name", test.getString("name"));
            try {
                JSONObject merged = SnapshotMerge.mergeLegacy(schema, base, local, remote);
                JSONObject nonempty = new JSONObject();
                JSONObject tables = merged.getJSONObject("tables");
                for (WorkspaceSchema.Table table : schema.tables) {
                    JSONArray rows = tables.getJSONArray(table.name());
                    if (rows.length() > 0) nonempty.put(table.name(), rows);
                }
                result.put("expected", nonempty).put("schemaVersion",merged.getInt("schemaVersion")).put("order", tables.names());
            } catch (SnapshotMerge.Conflict conflict) {
                result.put("failure", "conflict");
            } catch (JSONException invalid) {
                result.put("failure", "invalid");
            }
            if (!inputs.equals(base.toString() + local.toString() + remote.toString())) throw new AssertionError("Input mutation in " + test.getString("name"));
            results.put(result);
        }
        System.out.println(new JSONObject().put("schema", new JSONObject(SnapshotMerge.descriptor(schema))).put("cases",results));
    }
}
