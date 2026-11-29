"""Run original Android Java and the production Rust JNI on separate fresh SQLite files."""
import argparse
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from workspace_outbox_oracle import OWNER, NAME, ROOT, fixture_class, host_library, jar

B = "bbbbbbbbbbbbbbb"
BASE = 9_007_199_254_740_993
COLUMNS = "revision,change_version,clean_version,pending,pending_version"
KEEP = {"op": "keepLocal", "expectedRevision": BASE, "expectedChange": 7, "revision": BASE + 10}
ROW = (BASE, 7, 2, '{"operationId":"first"}', 7)
CASES = [
    ("dirty", ROW, {}, "kept"),
    ("already clean", (BASE, 7, 7, None, None), {}, "kept"),
    ("updated pending only", (BASE, 7, 5, '{"operationId":"replacement"}', 2), {}, "kept"),
    ("lower remote revision", ROW, {"revision": 1}, "kept"),
    ("same remote revision", ROW, {"revision": BASE}, "kept"),
    ("changed revision", ROW, {"expectedRevision": BASE + 1}, "changed"),
    ("changed local", ROW, {"expectedChange": 6}, "changed"),
    ("Android-null version", (BASE, 7, 2, '{"operationId":"first"}', None), {}, "kept"),
    ("Android object syntax", (BASE, 7, 2, "{id:'first'}", 7), {}, "kept"),
    ("bad pending", (BASE, 7, 2, "{", None), {}, "error"),
    ("wrong top level", (BASE, 7, 2, "[]", 7), {}, "error"),
    ("malformed before stale", (BASE, 7, 2, "bad", 7), {"expectedRevision": 1}, "error"),
    ("statement failure", ROW, {}, "error"),
    ("missing row", None, {}, "not_ready"),
]

def make_db(directory, owner, builder):
    file = directory / ("healthmate_" + owner + "SQLite.db")
    if builder:
        subprocess.run([builder, directory, owner], check=True)
    with sqlite3.connect(file) as db:
        if not builder:
            db.executescript("""
                PRAGMA user_version=13;
                CREATE TABLE sync_workspace(id INTEGER PRIMARY KEY CHECK(id=1),
                  revision INTEGER NOT NULL, change_version INTEGER NOT NULL, clean_version INTEGER NOT NULL,
                  pending TEXT, pending_version INTEGER);
                CREATE TABLE weight_log(id TEXT PRIMARY KEY, weight_kg REAL, date TEXT, notes TEXT, created_at TEXT);
            """)
        db.execute(
            "INSERT INTO weight_log(id,weight_kg,date,notes,created_at) VALUES(?,?,?,?,?)",
            (owner, 55.125, "2026-11-28", "Hồ sơ thử", "2026-11-28T12:00:00Z"),
        )
    return file


def snapshot(file):
    with sqlite3.connect(file) as db:
        return (db.execute("SELECT "+COLUMNS+" FROM sync_workspace").fetchone(),
                db.execute("SELECT * FROM weight_log ORDER BY id").fetchall())

def run_case(java, scratch, library, schema, directory, native, case, builder):
    name, row, change, status = case
    file = make_db(directory, OWNER, builder)
    other = make_db(directory, B, builder)
    with sqlite3.connect(file) as db:
        db.execute("DELETE FROM sync_workspace")
        if row:
            db.execute("INSERT INTO sync_workspace VALUES(1,?,?,?,?,?)", row)
        if name == "statement failure":
            db.executescript("""CREATE TRIGGER refuse AFTER UPDATE ON sync_workspace BEGIN
                INSERT INTO weight_log(id,weight_kg,date,notes,created_at)
                VALUES('rollback',23.5,'2026-11-29',NULL,'2026-11-29T12:00:00Z');
                SELECT RAISE(ABORT,'controlled failure'); END;""")
    before = snapshot(file)
    untouched = snapshot(other)
    command = dict(KEEP, **change)
    output = subprocess.check_output(
        ["java", "-Djava.library.path="+str(scratch), "-cp", java,
         "com.healthmate.ai.sync.WorkspaceOutboxOracle", "native" if native else "old",
         str(library), str(schema), str(directory), OWNER, NAME],
        input=json.dumps(command), text=True)
    got = json.loads(output)["status"]
    assert got == status, (name, status, got)
    after = snapshot(file)
    expected = (command["revision"], row[1], row[2], None, None) if got == "kept" else before[0]
    assert after == (expected, before[1]), (name, after, expected)
    assert snapshot(other) == untouched, name
    return (name, got, after)

def run(reference_only, profile, check_entry):
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    android = os.environ.get("ANDROID_JAR") or sorted(sdk.glob("platforms/*/android.jar"))[-1]
    cp = os.pathsep.join(map(str, [jar("com.vaadin.external.google/android-json", "android-json-*.jar"),
                           jar("org.xerial/sqlite-jdbc", "sqlite-jdbc-*.jar"), android]))
    with tempfile.TemporaryDirectory(prefix="hm-keep-local-") as tmp:
        scratch = Path(tmp)
        schema = ROOT / "schema/workspace.json"
        if check_entry:
            java = fixture_class(scratch, False, cp)
            bytecode = subprocess.check_output(
                ["javap", "-c", "-p", "-cp", java, "com.healthmate.ai.sync.WorkspaceStore"], text=True)
            signature = "native void keepLocalNative(java.lang.String, java.lang.String, java.lang.String, long, long, long)"
            assert signature in bytecode, "Missing the Rust keepLocal entry point"
            assert "Method keepLocalNative:" in bytecode, "keepLocal does not enter JNI"
            print("PASS keepLocal native declaration and call")
            return
        library, builder = (Path("unused"), None) if reference_only else host_library(scratch, profile)
        baseline = None
        for native in ([False] if reference_only else [False, True]):
            java = fixture_class(scratch, not native, cp)
            outcomes = []
            for case in CASES:
                with tempfile.TemporaryDirectory(dir=scratch) as directory:
                    outcomes.append(run_case(java, scratch, library, schema, Path(directory), native, case, builder))
            if native:
                assert outcomes == baseline
            baseline = outcomes
            print(("JNI" if native else "Java a34dd49b"), len(outcomes), [(n, status) for n,status,_ in outcomes])

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--reference-only", action="store_true")
    parser.add_argument("--profile", choices=["debug", "release"], default="debug")
    parser.add_argument("--check-entry", action="store_true")
    args = parser.parse_args()
    run(args.reference_only, args.profile, args.check_entry)
