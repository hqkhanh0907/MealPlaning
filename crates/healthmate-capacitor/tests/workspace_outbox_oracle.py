"""Compare the production outbox JNI and the historical Android methods on real SQLite files."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import uuid

TESTS=Path(__file__).resolve().parent
CRATE=TESTS.parent
ROOT=CRATE.parents[1]
LEGACY="4ad88029"
ANDROID=Path("scripts/android-native/mealplan-sync")
OWNER="aaaaaaaaaaaaaaa"
NAME="healthmate_"+OWNER

def jar(group,name):
    for root in (Path(os.environ.get("GRADLE_USER_HOME",Path.home()/".gradle")),Path.home()/".gradle"):
        matches=sorted((root/"caches/modules-2/files-2.1"/group).glob("**/"+name))
        if matches:return matches[-1]
    raise SystemExit("Missing cached test dependency "+name)

def src(path,legacy):
    if not legacy:return (ROOT/path).read_text()
    return subprocess.check_output(["git","-C",str(ROOT),"show",LEGACY+":"+path.as_posix()],text=True)

def section(source,start,end):
    return source[source.index(start):source.index(end,source.index(start))]

def fixture_class(scratch,legacy,cp):
    folder=scratch/("java-before" if legacy else "java-after");folder.mkdir()
    original=src(ANDROID/"WorkspaceStore.java",legacy)
    template=(TESTS/"WorkspaceOutboxOracle.java").read_text()
    blocks={"HISTORICAL_RECORDS":section(original,"    record Pending","    private final SQLiteDatabase"),
            "PREPARATION_METHODS":section(original,"    State state()", "    void acknowledge("),
            "HISTORICAL_SNAPSHOT":section(original,"    private JSONObject snapshot()", "    private void replace("),
            "HISTORICAL_UTILITIES":section(original,"    private String columns(", "    @Override public void close()")}
    if legacy:
        keep_source = subprocess.check_output(
            ["git", "-C", str(ROOT), "show", "a34dd49b:" + (ANDROID/"WorkspaceStore.java").as_posix()], text=True)
    else:
        keep_source = original
    blocks["KEEP_LOCAL_METHOD"] = section(keep_source, "    void keepLocal(", "    private void update(")
    for name,code in blocks.items():template=template.replace("    /* "+name+" */",code)
    (folder/"WorkspaceOutboxOracle.java").write_text(template)
    (folder/"WorkspaceSchema.java").write_text(src(ANDROID/"WorkspaceSchema.java",legacy))
    subprocess.run(["javac","-encoding","UTF-8","-cp",cp,"-d",str(folder),str(folder/"WorkspaceOutboxOracle.java"),str(folder/"WorkspaceSchema.java")],check=True)
    return str(folder)+os.pathsep+cp

def host_library(scratch, profile="debug"):
    manifest=scratch/"jni";manifest.mkdir()
    def quoted(path):return json.dumps(str(path))
    (manifest/"Cargo.toml").write_text("""
[package]
name="workspace-outbox-oracle"
version="0.1.0"
edition="2024"
[lib]
name="outbox_fixture_jni"
path="lib.rs"
crate-type=["cdylib"]
[[bin]]
name="create-outbox-fixture"
path="fixture.rs"
[dependencies]
jni="=0.21.1"
serde_json="1"
healthmate-capacitor={path="""+quoted(CRATE)+"""}
healthmate-store={path="""+quoted(ROOT/"crates/healthmate-store")+"""}
[workspace]
""")
    (manifest/"lib.rs").write_text("mod workspace_outbox { pub use healthmate_capacitor::workspace_outbox::*; #[path="+quoted(CRATE/"src/workspace_outbox_jni.rs")+"] mod bridge; }")
    (manifest/"fixture.rs").write_text('fn main(){let a:Vec<_>=std::env::args().collect();healthmate_store::open_account(std::path::Path::new(&a[1]),&a[2],healthmate_store::DatabaseFlavor::Production).unwrap();}')
    shutil.copyfile(CRATE/"Cargo.lock",manifest/"Cargo.lock")
    target=Path(os.environ.get("CARGO_TARGET_DIR",ROOT/"target/outbox-oracle"))
    subprocess.run(["cargo","build", *(["--release"] if profile == "release" else []), "--offline","--manifest-path",str(manifest/"Cargo.toml"),"--target-dir",str(target)],check=True)
    suffix="dylib" if sys.platform=="darwin" else "so"
    library=scratch/("libhealthmate_capacitor."+suffix);shutil.copyfile(target/profile/("liboutbox_fixture_jni."+suffix),library)
    return library,target/profile/"create-outbox-fixture"

def run(profile="debug"):
    sdk=Path(os.environ.get("ANDROID_HOME",Path.home()/"Library/Android/sdk"))
    platforms=sorted(sdk.glob("platforms/*/android.jar"),reverse=True)
    platform=os.environ.get("ANDROID_JAR") or (str(platforms[0]) if platforms else None)
    if not platform:raise SystemExit("Set ANDROID_JAR to the Android SDK platform jar")
    cp=os.pathsep.join(map(str,[jar("com.vaadin.external.google/android-json","android-json-*.jar"),jar("org.xerial/sqlite-jdbc","sqlite-jdbc-*.jar"),platform]))
    with tempfile.TemporaryDirectory(prefix="hm-outbox-parity-") as tmp:
        scratch=Path(tmp);library,builder=host_library(scratch,profile)
        schema=scratch/"workspace.json";schema.write_text(src(Path("schema/workspace.json"),True))
        assert json.loads(schema.read_text())==json.loads((ROOT/"schema/workspace.json").read_text()),"Review schema changes before reusing this oracle"
        results=[]
        for legacy in (True,False):
            java=fixture_class(scratch,legacy,cp);directory=scratch/("old" if legacy else "new");directory.mkdir()
            subprocess.run([str(builder),str(directory),OWNER],check=True);file=directory/(NAME+"SQLite.db")
            def execute(sql,params=()):
                with sqlite3.connect(file) as db:db.execute(sql,params)
            def state():
                with sqlite3.connect(file) as db:return db.execute("SELECT revision,change_version,clean_version,pending,pending_version FROM sync_workspace WHERE id=1").fetchone()
            def call(op):
                command=["java","-Djava.library.path="+str(scratch),"-cp",java,"com.healthmate.ai.sync.WorkspaceOutboxOracle","old" if legacy else "native",str(library),str(schema),str(directory),OWNER,NAME]
                return json.loads(subprocess.check_output(command,input=json.dumps(op),text=True))
            captures=[]
            assert call({"op":"prepare"})["wire"] is None
            execute("UPDATE sync_workspace SET revision=9007199254740993")
            execute("INSERT INTO weight_log(id,date,weight_kg,notes,created_at) VALUES(?,?,?,?,?)",("z","2026-11-28",72.125,'Đậu / \"quoted\"\nline',"2026-11-28"))
            execute("INSERT INTO weight_log(id,date,weight_kg,notes,created_at) VALUES(?,?,?,?,?)",("a","2026-11-29",61.0,None,"2026-11-28"))
            p=call({"op":"prepare"});one=state();text=one[3];first=json.loads(text);assert uuid.UUID(first["operationId"]).version==4
            captures.append(("prepare",first,p["wire"],one[0:3],p["version"],one[3]))
            execute("UPDATE weight_log SET weight_kg=? WHERE id='z'",(7e-7,))
            assert call({"op":"prepare"})==p and state()[3:]==one[3:]
            call({"op":"resolution","id":"old-id","revision":11,"choices":{"weight_kg":"local"}});assert state()[3:]==one[3:]
            call({"op":"resolution","id":first["operationId"],"revision":11,"choices":{"weight_kg":"local"}})
            rebased=state();req=json.loads(rebased[3]);assert "resolution" not in req and req["operationId"]!=first["operationId"]
            captures.append(("edit while pending",req,call({"op":"prepare"})["wire"],rebased[0:3],rebased[4],rebased[3]))
            choices={"workout/set":{"weight_kg":"server","notes":"local"}}
            call({"op":"resolution","id":req["operationId"],"revision":12,"choices":choices})
            resolved=state();choice=json.loads(resolved[3]);assert choice["resolution"]=={"revision":12,"choices":choices}
            captures.append(("unchanged selection",choice,call({"op":"prepare"})["wire"],resolved[0:3],resolved[4],resolved[3]))
            oldraw=' { "operationId":"historical", "baseRevision":7, "extension":"keep me", "snapshot":{"tables":{}}, "mergeIndependent":true } '
            execute("UPDATE sync_workspace SET pending=?,pending_version=change_version",(oldraw,))
            assert call({"op":"prepare"})["wire"] and state()[3]==oldraw
            call({"op":"resolution","id":"historical","revision":15,"choices":{"x":"local"}})
            last=state();old=json.loads(last[3]);assert old["extension"]=="keep me"
            captures.append(("stored extension",old,call({"op":"prepare"})["wire"],last[0:3],last[4],last[3]))
            execute("UPDATE sync_workspace SET pending=?,pending_version=NULL",(oldraw,))
            assert call({"op":"prepare"})["version"]==0 and state()[3:]==(oldraw,None)
            normalized=[]
            for tag,value,wire,counters,version,raw in captures:
                opid=value["operationId"];assert uuid.UUID(opid).version==4
                value=dict(value,operationId="{uuid}"); wire=wire.replace(opid,"{uuid}")
                normalized.append((tag,value,wire,counters,version,raw.replace(opid,"{uuid}")))
            results.append(normalized)
        for old,new in zip(*results):
            assert old[0:2]==new[0:2] and old[3:]==new[3:],old[0]+" request/counter difference"
            assert json.loads(old[2])==json.loads(new[2]),old[0]+" wire data mismatch"
            assert old[2]==new[2],old[0]+" Java wire bytes differ"
        print("PASS historical Java "+LEGACY+" and production JNI: four canonical request comparisons, clean, loss, later edit, stale operation, choice, re-open and legacy pending bytes")
if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", choices=["debug", "release"], default="debug")
    run(parser.parse_args().profile)
