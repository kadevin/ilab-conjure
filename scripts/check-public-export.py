#!/usr/bin/env python3
"""Check the Git index that would be published, including force-added files."""

from __future__ import annotations

import os
from pathlib import PurePosixPath
import re
import subprocess
import sys


PRIVATE_ROOTS = {".codex-local", "data", "input", "inputs", "output", "outputs"}
PRIVATE_FILES = {"agent.md", "agents.md", "agents.override.md", "auth.json"}
PRIVATE_SUFFIXES = {
    ".db", ".db-shm", ".db-wal", ".sqlite", ".sqlite-shm",
    ".sqlite-wal", ".sqlite3", ".sqlite3-shm", ".sqlite3-wal", ".log",
}
# Use the same expression for Git's extended regex and Python's path checks.
SENSITIVE_TEXT = "/Users" + "/ilab|(^|[^A-Za-z0-9_])sk-[A-Za-z0-9_-]{20,}"


def is_private_path(path: str) -> bool:
    name = PurePosixPath(path.casefold())
    return (
        name.parts[0] in PRIVATE_ROOTS
        or name.parts[:2] == ("docs", "superpowers")
        or name.name in PRIVATE_FILES
        or name.name == ".env"
        or (name.name.startswith(".env.") and name.name != ".env.example")
        or name.suffix in PRIVATE_SUFFIXES
    )


def check_index() -> list[str]:
    entries = subprocess.check_output(["git", "ls-files", "--stage", "-z"]).split(b"\0")
    problems = []
    design_tracked = False
    for entry in filter(None, entries):
        metadata, raw_path = entry.split(b"\t", 1)
        mode, oid, stage = metadata.split()
        path = os.fsdecode(raw_path)
        if re.search(SENSITIVE_TEXT, path):
            problems.append("Sensitive Git index filename (redacted)")
            continue
        if stage != b"0":
            problems.append(f"{path!r}: unresolved Git index entry")
        if path == "DESIGN.md" and mode in {b"100644", b"100755"} and stage == b"0":
            design_tracked = True
        if is_private_path(path):
            problems.append(f"{path!r}: private path in public Git index")
        elif mode == b"120000":
            # git grep skips symlinks. Read the staged link text without following it.
            target = subprocess.check_output(["git", "cat-file", "blob", oid.decode("ascii")])
            if re.search(SENSITIVE_TEXT, os.fsdecode(target)):
                problems.append(f"{path!r}: private path or credential in symlink target")
    if not design_tracked:
        problems.append("DESIGN.md must be tracked as a regular file")

    result = subprocess.run(
        ["git", "grep", "--cached", "--text", "-l", "-z", "-E", "-e", SENSITIVE_TEXT, "--"],
        capture_output=True, check=False,
    )
    if result.returncode not in {0, 1}:
        raise RuntimeError("Unable to scan Git index text with git grep")
    for match in filter(None, result.stdout.split(b"\0")):
        path = os.fsdecode(match)
        if not re.search(SENSITIVE_TEXT, path):
            problems.append(f"{path!r}: contains a private path or credential pattern")
    return problems


def main() -> int:
    try:
        problems = check_index()
    except (OSError, subprocess.CalledProcessError, RuntimeError) as error:
        print(f"Public export check failed: {error}", file=sys.stderr)
        return 1
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    print("Public Git index verified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
