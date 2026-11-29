"""Compare Android's historical adoption with the production JNI on fresh account databases."""
import argparse
from copy import deepcopy
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile

from workspace_outbox_oracle import ANDROID, NAME, OWNER, ROOT, TESTS, host_library, jar, section


REVISION = "a34dd49b"
OTHER = "bbbbbbbbbbbbbbb"
LARGE_REVISION = 9_007_199_254_740_993
STAMP = "2026-11-28T01:00:00Z"
SCHEMA = ROOT / "schema/workspace.json"
TABLES = json.loads(SCHEMA.read_text())
STATE = "SELECT revision,change_version,clean_version,pending,pending_version FROM sync_workspace"


def source(filename, historical):
    path = ANDROID / filename
    if historical:
        return subprocess.check_output(["git", "-C", ROOT, "show", f"{REVISION}:{path}"], text=True)
    return (ROOT / path).read_text()


def classpath(scratch):
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    android = Path(os.environ.get("ANDROID_JAR", sdk / "platforms/android-36/android.jar"))
    json_sources = Path(os.environ.get("ANDROID_JSON_SOURCES", sdk / "sources/android-36.1/org/json"))
    if not (json_sources / "JSONObject.java").is_file():
        raise SystemExit("Set ANDROID_JSON_SOURCES to the Android SDK org/json source directory")
    annotations = {
        "libcore.util.NonNull": "@Target({ElementType.TYPE_USE, ElementType.METHOD, ElementType.PARAMETER})",
        "libcore.util.Nullable": "@Target({ElementType.TYPE_USE, ElementType.METHOD, ElementType.PARAMETER})",
        "android.annotation.SystemApi": "",
        "android.compat.annotation.UnsupportedAppUsage": "",
    }
    sources = list(json_sources.glob("*.java"))
    for qualified_name, target in annotations.items():
        package, name = qualified_name.rsplit(".", 1)
        path = scratch.joinpath(*package.split("."), name + ".java")
        path.parent.mkdir(parents=True, exist_ok=True)
        members = "enum Client { MODULE_LIBRARIES } Client client();" if name == "SystemApi" else ""
        path.write_text(f"package {package}; import java.lang.annotation.*; {target} public @interface {name} {{ {members} }}")
        sources.append(path)
    platform_json = scratch / "android-json"
    subprocess.run(["javac", "-d", platform_json, *sources], check=True)
    return os.pathsep.join(map(str, [platform_json, jar("org.xerial/sqlite-jdbc", "sqlite-jdbc-*.jar"), android]))


def compile_fixture(scratch, cp, historical):
    folder = scratch / ("before" if historical else "after")
    folder.mkdir()
    original = source("WorkspaceStore.java", historical)
    template = (TESTS / "WorkspaceOutboxOracle.java").read_text().split("public final class WorkspaceOutboxOracle {")[0]
    blocks = {
        "HISTORICAL_RECORDS": section(original, "    record Pending", "    private final SQLiteDatabase"),
        "PREPARATION_METHODS": section(original, "    State state()", "    void acknowledge("),
        "KEEP_LOCAL_METHOD": section(original, "    void adopt(", "    void keepLocal(")
        + section(original, "    private void markClean(", "    private JSONObject snapshot()"),
        "HISTORICAL_SNAPSHOT": section(original, "    private void replace(", "    private String columns("),
        "HISTORICAL_UTILITIES": section(original, "    private String columns(", "    @Override public void close()"),
    }
    for name, code in blocks.items():
        template = template.replace(f"    /* {name} */", code)
    template = template.replace("    static final class NotReady", "    static final class Incompatible extends Exception {}\n    static final class NotReady")
    template = template.replace('connection = DriverManager.getConnection("jdbc:sqlite:" + path);',
                                'connection = DriverManager.getConnection("jdbc:sqlite:" + path);\n        execSQL("PRAGMA foreign_keys=ON");')
    template = template.replace("    void execSQL(String sql, Object[] args) throws SQLException {", """
    void execSQL(String sql) { execSQL(sql, new Object[0]); }
    void execSQL(String sql, Object[] args) {
        try { execute(sql, args); }
        catch (SQLException error) { throw new IllegalStateException(error); }
    }
    private void execute(String sql, Object[] args) throws SQLException {""")
    template = template.replace("for (int i = 0; i < args.length; i++) p.setObject(i + 1, args[i]);", """
            for (int i = 0; i < args.length; i++) {
                Object value = args[i];
                if (value instanceof Boolean b) value = b ? 1 : 0;
                if (value instanceof JSONObject || value instanceof JSONArray) value = value.toString();
                p.setObject(i + 1, value);
            }""")
    store = folder / "WorkspaceStore.java"
    store.write_text(template)
    schema = folder / "WorkspaceSchema.java"
    schema.write_text(source("WorkspaceSchema.java", historical))
    subprocess.run(["javac", "-encoding", "UTF-8", "-cp", cp, "-d", folder, store, schema,
                    TESTS / "WorkspaceAdoptOracle.java"], check=True)
    return str(folder) + os.pathsep + cp


def capture(file):
    with sqlite3.connect(file) as db:
        return db.execute(STATE).fetchone(), {
            table: db.execute(f'SELECT * FROM "{table}" ORDER BY "{definition["key"]}"').fetchall()
            for table, definition in TABLES.items()
        }


def snapshot_fixture():
    snapshot = {"schemaVersion": 13, "tables": {name: [] for name in TABLES}}
    snapshot["tables"]["weight_log"] = [dict(id="weigh", date="2026-11-28", weight_kg=60.25,
                                                   notes=None, created_at=STAMP)]
    return snapshot


def cases():
    linked = snapshot_fixture()
    linked["tables"].update(
        ingredient=[dict(id="ig", name="Đậu", category="Khác", calories=9, protein=1, carbs=1,
                         fat=0, fiber=0, source="manual", created_at=STAMP, updated_at=None)],
        dish=[dict(id="meal", name="Canh", description=None, type="ingredient_based", source="custom",
                   servings=2, image_url=None, meal_tag=None, is_favorite=True, created_at=STAMP, updated_at=None)],
        dish_ingredient=[dict(id="link", dish_id="meal", ingredient_id="ig", gram_weight=25, sort_order=0)],
    )
    no_parent = deepcopy(linked)
    no_parent["tables"]["ingredient"].clear()
    missing_table = snapshot_fixture()
    del missing_table["tables"]["workout_set"]
    missing_column = snapshot_fixture()
    del missing_column["tables"]["weight_log"][0]["notes"]
    repeated = snapshot_fixture()
    repeated["tables"]["weight_log"] *= 2
    wrong_array = snapshot_fixture()
    wrong_array["tables"]["weight_log"] = {}
    extended = snapshot_fixture()
    extended["tables"]["unknown_table"] = False
    extended["tables"]["weight_log"][0].update(unknown_column=True, notes={"b": 2, "a": [None, "é"]})
    pending = "{id:'current'}"
    return [
        ("clean", {}, {}, "accepted", 5),
        ("stale revision", {}, {"expectedRevision": LARGE_REVISION - 1}, "changed", None),
        ("local edit after download", {}, {"expectedChange": 2}, "changed", None),
        ("dirty", {"clean_version": 1}, {}, "changed", None),
        ("overwrite dirty", {"clean_version": 1}, {"overwrite": True}, "accepted", 5),
        ("overwrite stale", {"clean_version": 1}, {"overwrite": True, "expectedChange": 2}, "changed", None),
        ("pending with null version", {"pending": pending}, {}, "changed", None),
        ("overwrite pending with null version", {"pending": pending}, {"overwrite": True}, "accepted", 5),
        ("malformed pending precedes staleness", {"pending": "[]"}, {"expectedChange": 2}, "error", None),
        ("coerced schema version", {}, {"remote": dict(snapshot_fixture(), schemaVersion="13.9")}, "accepted", 5),
        ("unsupported schema version", {}, {"remote": dict(snapshot_fixture(), schemaVersion=12)}, "incompatible", None),
        ("missing table", {}, {"remote": missing_table}, "error", None),
        ("missing nullable column", {}, {"remote": missing_column}, "error", None),
        ("wrong row list type", {}, {"remote": wrong_array}, "error", None),
        ("duplicate primary key", {}, {"remote": repeated}, "error", None),
        ("extra fields and object binding", {}, {"remote": extended}, "accepted", 5),
        ("linked ingredients and dishes", {}, {"remote": linked}, "accepted", 8),
        ("missing ingredient parent", {}, {"remote": no_parent}, "error", None),
        ("stale before malformed snapshot", {}, {"expectedChange": 2, "remote": missing_table}, "changed", None),
        ("final update trigger fails", {}, {"remote": linked}, "error", None),
    ]


def run_case(cp, scratch, library, builder, case, historical):
    name, overrides, changes, wanted, clean = case
    for owner in (OWNER, OTHER):
        subprocess.run([builder, scratch, owner], check=True)
    file = scratch / (NAME + "SQLite.db")
    other = scratch / f"healthmate_{OTHER}SQLite.db"
    with sqlite3.connect(file) as db:
        db.execute("INSERT INTO weight_log (id,date,weight_kg,created_at) VALUES('local','2026-11-28',70,?)", (STAMP,))
        initial = dict(revision=LARGE_REVISION, change_version=3, clean_version=3, pending=None, pending_version=None)
        initial.update(overrides)
        db.execute("UPDATE sync_workspace SET " + ",".join(k + "=?" for k in initial), tuple(initial.values()))
        if name == "final update trigger fails":
            db.execute("""CREATE TRIGGER refuse AFTER UPDATE OF revision ON sync_workspace BEGIN
                INSERT INTO weight_log (id,date,weight_kg,created_at) VALUES('rollback','2026-11-28',20,'fixture');
                SELECT RAISE(ABORT,'fixture rollback'); END""")
    with sqlite3.connect(other) as db:
        db.execute("INSERT INTO weight_log (id,date,weight_kg,created_at) VALUES('other','2026-11-28',80,?)", (STAMP,))
    before, second = capture(file), capture(other)
    command = dict(expectedRevision=LARGE_REVISION, expectedChange=3, revision=LARGE_REVISION + 10,
                   overwrite=False, remote=snapshot_fixture())
    command.update(changes)
    result = subprocess.run(
        ["java", "-cp", cp, "com.healthmate.ai.sync.WorkspaceAdoptOracle", "old" if historical else "native",
         library, SCHEMA, scratch, OWNER, NAME], input=json.dumps(command), text=True, capture_output=True, check=True,
    )
    status, after = result.stdout.strip(), capture(file)
    assert status == wanted, (name, wanted, status, result.stderr)
    if status == "accepted":
        assert after[0] == (command["revision"], clean, clean, None, None), (name, after[0])
        assert len(after[1]["weight_log"]) == 1 and after[1]["weight_log"][0][0] == "weigh", (name, after)
    else:
        assert after == before, (name, after, before)
    assert capture(other) == second, name
    return name, status, after


def run(args):
    with tempfile.TemporaryDirectory(prefix="hm-workspace-adopt-") as temporary:
        scratch = Path(temporary)
        cp = classpath(scratch)
        if args.check_entry:
            java = compile_fixture(scratch, cp, False)
            bytecode = subprocess.check_output(["javap", "-c", "-p", "-cp", java,
                                                "com.healthmate.ai.sync.WorkspaceStore"], text=True)
            assert "Method adoptNative:" in bytecode, "WorkspaceStore.adopt does not enter Rust JNI"
            print("PASS WorkspaceStore.adopt enters Rust JNI")
            return
        if args.reference_builder:
            library, builder = Path("unused"), args.reference_builder
            implementations = [True]
        else:
            library, builder = host_library(scratch, args.profile)
            implementations = [True, False]
        baseline = None
        for historical in implementations:
            java = compile_fixture(scratch, cp, historical)
            outcomes = []
            for case in cases():
                with tempfile.TemporaryDirectory(dir=scratch) as directory:
                    outcomes.append(run_case(java, Path(directory), library, builder, case, historical))
            if baseline is not None:
                assert outcomes == baseline, [(old[0], old[1], new[1]) for old, new in zip(baseline, outcomes) if old != new]
            baseline = outcomes
            label = f"Java {REVISION}" if historical else "Rust JNI"
            print(f"PASS {label} {len(outcomes)} adoption scenarios")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", choices=("debug", "release"), default="debug")
    parser.add_argument("--reference-builder", type=Path, help="Run the baseline with an existing production-schema fixture builder")
    parser.add_argument("--check-entry", action="store_true")
    run(parser.parse_args())
