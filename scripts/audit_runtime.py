"""Audit the runtime lock with a temporary Pillow exception. See docs/dependency-security.md."""
from __future__ import annotations

import re
import subprocess
import tempfile
from datetime import UTC, date, datetime
from pathlib import Path


LOCK = Path(__file__).resolve().parents[1] / "requirements-webui.txt"
ADVISORY = "CVE-2026-137940"
EXPIRES = date(2027, 1, 9)


def audit_runtime(today: date) -> int:
    text = LOCK.read_text(encoding="utf-8")
    # Include Windows pins when pip-audit evaluates markers on a Linux runner.
    all_platforms = text.replace(' ; platform_system == "Windows"', '')
    if text == all_platforms:
        return _audit(LOCK, text, today)
    with tempfile.TemporaryDirectory() as directory:
        audit_lock = Path(directory) / LOCK.name
        audit_lock.write_text(all_platforms, encoding="utf-8")
        return _audit(audit_lock, all_platforms, today)


def _audit(lock: Path, text: str, today: date) -> int:
    command = ["pip-audit", "--disable-pip", "--require-hashes", "-r", str(lock)]
    pins = re.findall(r"^pillow==(\S+)", text, re.IGNORECASE | re.MULTILINE)
    if pins == ["13.0.0"] and today < EXPIRES:
        print(
            f"::warning::Ignoring {ADVISORY} for Pillow 13.0.0 until {EXPIRES} UTC. "
            "See docs/dependency-security.md for the ImageMath assessment.",
            flush=True,
        )
        command.extend(["--ignore-vuln", ADVISORY])
    elif pins == ["13.0.0"]:
        print(f"{ADVISORY} exception expired on {EXPIRES} UTC. Running the full audit.", flush=True)
    return subprocess.run(command, check=False).returncode


if __name__ == "__main__":
    raise SystemExit(audit_runtime(datetime.now(UTC).date()))
