"""Audit the runtime lock with a temporary Pillow exception. See docs/dependency-security.md."""
from __future__ import annotations

import re
import subprocess
from datetime import UTC, date, datetime
from pathlib import Path


LOCK = Path(__file__).resolve().parents[1] / "requirements-webui.txt"
ADVISORY = "CVE-2026-137940"
EXPIRES = date(2027, 1, 9)


def audit_runtime(today: date) -> int:
    command = ["pip-audit", "--disable-pip", "--require-hashes", "-r", str(LOCK)]
    pins = re.findall(r"^pillow==(\S+)", LOCK.read_text(encoding="utf-8"), re.IGNORECASE | re.MULTILINE)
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
