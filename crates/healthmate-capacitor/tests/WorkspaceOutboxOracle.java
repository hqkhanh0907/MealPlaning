package com.healthmate.ai.sync;

import java.io.FileNotFoundException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.*;
import java.util.*;
import org.json.*;

final class WorkspaceStore implements AutoCloseable {
    /* HISTORICAL_RECORDS */
    private final Sqlite database;
    private final WorkspaceSchema schema;
    private final String directory, owner, databaseName;
    WorkspaceStore(String directory, String owner, String name, WorkspaceSchema schema) throws Exception {
        this.directory = directory;
        this.owner = owner;
        this.databaseName = name;
        this.schema = schema;
        database = new Sqlite(Path.of(directory, name + "SQLite.db"));
    }
    /* PREPARATION_METHODS */
    /* KEEP_LOCAL_METHOD */
    /* HISTORICAL_SNAPSHOT */
    /* HISTORICAL_UTILITIES */
    public void close() throws Exception {
        database.connection.close();
    }
    static final class NotReady extends Exception {}
    static final class Changed extends Exception {}
}
final class SessionVault {
    interface Checked<T> {
        T run() throws Exception;
    }
    static final class SessionChanged extends Exception {}
}
final class TextUtils {
    static String join(String delimiter, List<String> values) {
        return String.join(delimiter, values);
    }
}
final class Cursor implements AutoCloseable {
    static final int FIELD_TYPE_NULL = 0, FIELD_TYPE_INTEGER = 1, FIELD_TYPE_FLOAT = 2, FIELD_TYPE_STRING = 3,
                     FIELD_TYPE_BLOB = 4;
    final PreparedStatement statement;
    final ResultSet rows;
    Cursor(PreparedStatement statement) throws SQLException {
        this.statement = statement;
        rows = statement.executeQuery();
    }
    boolean moveToFirst() throws SQLException {
        return rows.next();
    }
    boolean moveToNext() throws SQLException {
        return rows.next();
    }
    boolean isNull(int pos) throws SQLException {
        return rows.getObject(pos + 1) == null;
    }
    long getLong(int pos) throws SQLException {
        return rows.getLong(pos + 1);
    }
    double getDouble(int pos) throws SQLException {
        return rows.getDouble(pos + 1);
    }
    String getString(int pos) throws SQLException {
        return rows.getString(pos + 1);
    }
    int getType(int pos) throws SQLException {
        Object v = rows.getObject(pos + 1);
        if (v == null)
            return FIELD_TYPE_NULL;
        if (v instanceof Float || v instanceof Double)
            return FIELD_TYPE_FLOAT;
        if (v instanceof Number)
            return FIELD_TYPE_INTEGER;
        if (v instanceof String)
            return FIELD_TYPE_STRING;
        return FIELD_TYPE_BLOB;
    }
    public void close() throws SQLException {
        try {
            rows.close();
        } finally {
            statement.close();
        }
    }
}
final class Sqlite {
    final Connection connection;
    boolean successful;
    Sqlite(Path path) throws Exception {
        connection = DriverManager.getConnection("jdbc:sqlite:" + path);
    }
    Cursor rawQuery(String sql, String[] args) throws SQLException {
        PreparedStatement p = connection.prepareStatement(sql);
        if (args != null)
            for (int i = 0; i < args.length; i++) p.setString(i + 1, args[i]);
        return new Cursor(p);
    }
    void execSQL(String sql, Object[] args) throws SQLException {
        try (PreparedStatement p = connection.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) p.setObject(i + 1, args[i]);
            p.executeUpdate();
        }
    }
    void beginTransactionNonExclusive() throws SQLException {
        successful = false;
        try (Statement s = connection.createStatement()) {
            s.execute("BEGIN IMMEDIATE");
        }
    }
    void setTransactionSuccessful() {
        successful = true;
    }
    void endTransaction() throws SQLException {
        try (Statement s = connection.createStatement()) {
            s.execute(successful ? "COMMIT" : "ROLLBACK");
        }
    }
}
public final class WorkspaceOutboxOracle {
    public static void main(String[] args) throws Exception {
        if ("native".equals(args[0]))
            System.load(args[1]);
        JSONObject descriptor = new JSONObject()
                                    .put("schemaVersion", 13)
                                    .put("tables", new JSONObject(Files.readString(Path.of(args[2]))));
        JSONObject command =
            new JSONObject(new String(System.in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
        JSONObject output = new JSONObject();
        try (WorkspaceStore store =
                 new WorkspaceStore(args[3], args[4], args[5], new WorkspaceSchema(descriptor))) {
            if ("prepare".equals(command.getString("op"))) {
                WorkspaceStore.Pending p = store.prepare();
                output.put("wire", p == null ? JSONObject.NULL : p.request().toString())
                    .put("version", p == null ? JSONObject.NULL : p.version());
            } else if ("keepLocal".equals(command.getString("op"))) {
                WorkspaceStore.State expected = new WorkspaceStore.State(
                    command.getLong("expectedRevision"), command.getLong("expectedChange"), -20, null);
                try {
                    store.keepLocal(command.getLong("revision"), expected);
                    output.put("status", "kept");
                } catch (WorkspaceStore.Changed stale) {
                    output.put("status", "changed");
                } catch (WorkspaceStore.NotReady missing) {
                    output.put("status", "not_ready");
                } catch (Exception invalid) {
                    output.put("status", "error");
                }
            } else {
                store.prepareResolution(
                    command.getString("id"), command.getLong("revision"), command.getJSONObject("choices"));
            }
            System.out.println(output);
        }
    }
}
