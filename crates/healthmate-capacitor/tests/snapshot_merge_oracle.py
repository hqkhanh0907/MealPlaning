import json
import os
from pathlib import Path
import subprocess
import tempfile


def main():
    tests = Path(__file__).resolve().parent
    repo = tests.parents[2]
    gradle = Path(os.environ.get("GRADLE_USER_HOME", Path.home() / ".gradle"))
    jar = os.environ.get("ANDROID_JSON_JAR") or next(
        (str(p) for p in gradle.glob("caches/modules-2/files-2.1/com.vaadin.external.google/android-json/0.0.20131108.vaadin1/*/*.jar")),
        None,
    )
    if not jar:
        raise SystemExit("Set ANDROID_JSON_JAR to the android-json artifact used by the Android unit tests.")
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    platform = os.environ.get("ANDROID_JAR") or next(
        (str(p) for p in sorted(sdk.glob("platforms/*/android.jar"), reverse=True)), None
    )
    if not platform:
        raise SystemExit("Set ANDROID_HOME or ANDROID_JAR to the Android SDK used by the app.")
    cases = tests / "snapshot_merge_cases.json"
    schema = repo / "schema/workspace.json"
    app = repo / "scripts/android-native/mealplan-sync"
    cp = os.pathsep.join([jar, platform])
    with tempfile.TemporaryDirectory() as out:
        subprocess.run(["javac", "-encoding", "UTF-8", "-cp", cp, "-d", out, str(app/"WorkspaceSchema.java"), str(app/"SnapshotMerge.java"), str(tests/"SnapshotMergeOracle.java")], check=True)
        raw = subprocess.check_output(["java", "-cp", os.pathsep.join([out,cp]), "com.healthmate.ai.sync.SnapshotMergeOracle", str(schema), str(cases)], text=True)
    expected = json.loads(cases.read_text())
    output = json.loads(raw)
    results = output["cases"]
    shipped = json.loads(schema.read_text())
    table_order = list(shipped)
    assert output["schema"]["version"] == 13
    assert {t["name"]: (t["key"],set(t["columns"])) for t in output["schema"]["tables"]} == {
        name: (definition["key"], set(definition["cols"])) for name,definition in shipped.items()
    }
    assert len(expected) == len(results)
    for case, result in zip(expected, results):
        assert result["name"] == case["name"]
        if "failure" in case:
            assert result.get("failure") == case["failure"], (case["name"], result)
        else:
            assert result.get("expected") == case["expected"], (case["name"], result)
            assert set(result["order"]) == set(table_order) and result["schemaVersion"] == 13
    print(f"Java SnapshotMerge matched {len(results)} cases")


if __name__ == "__main__":
    main()
