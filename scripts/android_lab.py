import argparse
from contextlib import contextmanager, ExitStack
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


TMP = Path("/private/tmp")
RESERVE = 1024**3


def require(condition, message):
    if not condition:
        raise ValueError(message)


def save(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        out.write(json.dumps(data, indent=2).encode())
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, path)


def directory(path):
    require(path.is_dir() and path.resolve(strict=True) == path
            and path.stat().st_uid == os.getuid(), f"Unexpected directory: {path}")


@contextmanager
def allocation(parent, budget):
    directory(parent)
    require(budget > 0, "Specify an allocation budget in bytes")
    pool = TMP / f"mealplan-android-reservations-{os.getuid()}"
    pool.mkdir(mode=0o700, exist_ok=True)
    directory(pool)
    require(pool.stat().st_mode & 0o077 == 0, "Reservation directory is not private")
    with ExitStack() as resources:
        gate = resources.enter_context((pool / "lock").open("a"))
        fcntl.flock(gate, fcntl.LOCK_EX)
        device = parent.stat().st_dev
        reserved = 0
        for path in pool.glob("budget-*"):
            try:
                other = path.open("rb")
            except FileNotFoundError:
                continue
            with other:
                try:
                    fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    path.unlink(missing_ok=True)
                except BlockingIOError:
                    entry = json.load(other)
                    if entry["device"] == device:
                        reserved += entry["bytes"]
        free = shutil.disk_usage(parent).free
        require(free >= budget + reserved + RESERVE,
                f"Insufficient disk space: {free} available, {budget + reserved + RESERVE} required")
        fd, filename = tempfile.mkstemp(dir=pool, prefix="budget-")
        resources.callback(Path(filename).unlink, missing_ok=True)
        own = resources.enter_context(os.fdopen(fd, "w+b"))
        fcntl.flock(own, fcntl.LOCK_EX)
        own.write(json.dumps(dict(device=device, bytes=budget)).encode())
        own.flush()
        fcntl.flock(gate, fcntl.LOCK_UN)
        yield


def unused(disk):
    files = subprocess.run(["/usr/sbin/lsof", "-nP", "+D", disk], capture_output=True)
    require(files.returncode == 1 and not files.stdout and not files.stderr,
            f"Open files or incomplete process inventory: {disk}")
    commands = subprocess.check_output(["/bin/ps", "-axo", "command="], text=True)
    for line in commands.splitlines():
        if " -avd " in line and ("qemu-system" in line or "/emulator" in line):
            require(str(disk) not in line, f"Emulator still uses {disk}")


def retire(disk, owner, reason):
    """The caller holds its run lock and has checked completion and restore references."""
    directory(disk.parent)
    require(disk.name == "avd" or disk.suffix == ".avd", "Unexpected disk name")
    journal = disk.parent / ("." + disk.name + ".release.json")
    trash = disk.with_name("." + disk.name + ".releasing")
    if journal.exists():
        entry = json.loads(journal.read_bytes())
        require(entry["path"] == str(disk) and entry["owner"] == owner, "Foreign release receipt")
        if entry["phase"] == "done":
            require(not os.path.lexists(disk) and not os.path.lexists(trash), "Disk path was reused")
            return
    else:
        directory(disk)
        require(not os.path.lexists(trash) and bool(owner) and bool(reason), "Unbound cleanup")
        unused(disk)
        st = disk.stat()
        entry = dict(owner=owner, reason=reason, path=str(disk), device=st.st_dev,
                     inode=st.st_ino, phase="approved", before=shutil.disk_usage(disk.parent).free)
        save(journal, entry)
    for current in (disk, trash):
        if not os.path.lexists(current):
            continue
        directory(current)
        st = current.stat()
        require((st.st_dev, st.st_ino) == (entry["device"], entry["inode"]), "Disk identity changed")
        unused(current)
        if current == disk:
            require(not os.path.lexists(trash), "Release target exists")
            disk.rename(trash)
        else:
            shutil.rmtree(trash)
    entry.update(phase="done", after=shutil.disk_usage(disk.parent).free)
    save(journal, entry)


def recover(folder, owner):
    directory(folder)
    require(folder.parent == TMP and folder.name.startswith("mealplan-avdlab-"), "Foreign lab root")
    with (folder / "lab.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = json.loads((folder / "lab.json").read_bytes())
        require(state["owner"] == owner and state["path"] == str(folder), "Foreign lab")
        if state["phase"] == "passed" and not os.path.lexists(folder / "keep-avd"):
            retire(folder / "avd", owner, "Lab command passed and released its emulator")


def main():
    parser = argparse.ArgumentParser()
    modes = parser.add_subparsers(dest="mode", required=True)
    run = modes.add_parser("run")
    run.add_argument("--bytes", type=int, required=True)
    run.add_argument("command", nargs=argparse.REMAINDER)
    modes.add_parser("recover")
    args = parser.parse_args()
    owner = os.environ.get("CODEX_THREAD_ID")
    require(owner, "A Codex owner is required")
    for folder in TMP.glob("mealplan-avdlab-*"):
        if folder.is_symlink() or not (folder / "lab.json").is_file():
            continue
        if json.loads((folder / "lab.json").read_bytes()).get("owner") == owner:
            try:
                recover(folder, owner)
            except BlockingIOError:
                continue
    if args.mode == "recover":
        return
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    require(command, "Supply the lab command")
    folder = Path(tempfile.mkdtemp(prefix="mealplan-avdlab-", dir=TMP))
    print(folder, flush=True)
    with (folder / "lab.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = dict(owner=owner, path=str(folder), phase="running")
        save(folder / "lab.json", state)
        with allocation(folder, args.bytes):
            (folder / "avd").mkdir(mode=0o700)
            env = dict(os.environ, ANDROID_AVD_HOME=str(folder / "avd"), ANDROID_LAB_DIR=str(folder))
            result = subprocess.run(command, env=env)
        state["phase"] = "passed" if result.returncode == 0 else "failed"
        save(folder / "lab.json", state)
        if result.returncode:
            raise SystemExit(result.returncode)
        if not os.path.lexists(folder / "keep-avd"):
            retire(folder / "avd", owner, "Lab command passed and released its emulator")


if __name__ == "__main__":
    main()
