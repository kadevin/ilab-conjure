from __future__ import annotations

import unittest
from datetime import date
from unittest.mock import patch

from scripts import audit_runtime


class RuntimeAuditTests(unittest.TestCase):
    def test_only_the_reviewed_pin_and_advisory_are_exempt_before_expiry(self) -> None:
        before = date(2027, 1, 8)
        cases = (
            (before, "pillow==13.0.0", True),
            (date(2027, 1, 9), "pillow==13.0.0", False),
            (date(2027, 1, 10), "pillow==13.0.0", False),
            (before, "pillow==13.1.0", False),
            (before, "pillow==12.3.0", False),
            (before, "pillow==13.0.0.post1", False),
            (before, "# pillow==13.0.0", False),
        )
        self.assertEqual(audit_runtime.LOCK.name, "requirements-webui.txt")
        for today, pin, exempt in cases:
            with (
                self.subTest(today=today, pin=pin),
                patch("pathlib.Path.read_text", return_value=f"--require-hashes\n{pin} --hash=sha256:abc\n"),
                patch("scripts.audit_runtime.subprocess.run") as run,
                patch("builtins.print"),
            ):
                run.return_value.returncode = 1
                self.assertEqual(audit_runtime.audit_runtime(today), 1)
                expected = ["pip-audit", "--disable-pip", "--require-hashes", "-r", str(audit_runtime.LOCK)]
                if exempt:
                    expected.extend(["--ignore-vuln", "CVE-2026-137940"])
                run.assert_called_once_with(expected, check=False)

    def test_both_workflows_keep_the_build_audit_unfiltered(self) -> None:
        for name in ("ci.yml", "dependency-audit.yml"):
            with self.subTest(workflow=name):
                workflow = (audit_runtime.LOCK.parent / ".github" / "workflows" / name).read_text(encoding="utf-8")
                self.assertIn("python scripts/audit_runtime.py", workflow)
                self.assertIn("pip-audit --disable-pip --require-hashes -r requirements-build.txt", workflow)
                self.assertNotIn("--ignore-vuln", workflow)
