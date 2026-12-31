import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


CHECKER = Path(__file__).resolve().parents[1] / "scripts" / "check-public-export.py"


class PublicExportTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        # Never operate on a caller's repository or alternate index from a Git hook.
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.git("init", "--quiet")
        self.write("DESIGN.md", "# Design")
        self.git("add", "DESIGN.md")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, env=self.env, text=True).strip()

    def write(self, relative, content):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def check_export(self):
        return subprocess.run(
            [sys.executable, str(CHECKER)], cwd=self.root, env=self.env, capture_output=True,
            text=True, check=False,
        )

    def test_repository_ignore_rules_keep_local_data_out_and_allow_env_example(self):
        rules = (CHECKER.parents[1] / ".gitignore").read_text(encoding="utf-8")
        self.write(".gitignore", rules)
        private = [
            "AGENT.md", "AGENTS.md", "AGENTS.override.md", ".codex-local/config",
            "docs/superpowers/plan.md", "data/images/a.png", ".env", "settings/.env.local",
        ]
        ignored = self.git("check-ignore", "--", *private, ".env.example").splitlines()
        self.assertEqual(ignored, private)

    def test_private_paths_are_rejected_even_when_force_added(self):
        self.write(".gitignore", "*\n")
        paths = (
            "AGENTS.md", "nested/AGENTS.override.md", "docs/superpowers/plan.md",
            ".codex-local/plans/a.md", "data/images/example.png", "input/example.png",
            "outputs/example.png", "settings/.env.local", "nested/auth.json",
            "task.sqlite3-wal", "debug.log",
        )
        for path in paths:
            self.write(path, "synthetic")
        self.git("add", "--force", "--", *paths)

        result = self.check_export()

        self.assertEqual(result.returncode, 1)
        for path in paths:
            self.assertIn(f"{path!r}: private path", result.stderr)

    def test_scan_uses_the_index_and_does_not_print_credentials(self):
        credential = "sk-" + "synthetic" * 3
        self.write("notes.md", credential)
        self.write("AGENTS.md", "local instructions")
        self.write(".env.example", "API_KEY=YOUR_KEY_HERE")
        self.git("add", "--force", "notes.md", ".env.example")
        self.write("notes.md", "clean checkout")

        result = self.check_export()

        self.assertEqual(result.returncode, 1)
        self.assertIn("'notes.md': contains a private path or credential pattern", result.stderr)
        self.assertNotIn(credential, result.stderr)
        self.assertNotIn("AGENTS.md", result.stderr)

        self.git("add", "notes.md")
        self.write("notes.md", credential)
        self.assertEqual(self.check_export().returncode, 0)

    def test_private_host_path_and_dangling_agent_symlink_are_rejected(self):
        self.write("notes.md", "/Users" + "/ilab/synthetic")
        self.git("add", "notes.md")
        self.write("link-target.txt", "../missing-rules.md")
        blob = self.git("hash-object", "-w", "link-target.txt")
        self.git("update-index", "--add", "--cacheinfo", f"120000,{blob},AGENTS.md")

        result = self.check_export()

        self.assertEqual(result.returncode, 1)
        self.assertIn("'notes.md'", result.stderr)
        self.assertIn("'AGENTS.md': private path", result.stderr)

    def test_private_symlink_targets_and_sensitive_filenames_are_not_printed(self):
        credential = "sk-" + "synthetic" * 3
        self.write(credential, credential)
        self.git("add", "--force", "--", credential)
        self.write("link-target.txt", "/Users" + "/ilab/synthetic")
        blob = self.git("hash-object", "-w", "link-target.txt")
        self.git("update-index", "--add", "--cacheinfo", f"120000,{blob},example-link")

        result = self.check_export()

        self.assertEqual(result.returncode, 1)
        self.assertIn("filename (redacted)", result.stderr)
        self.assertIn("'example-link'", result.stderr)
        self.assertNotIn(credential, result.stderr)
        self.assertNotIn("/Users" + "/ilab", result.stderr)

    def test_binary_attributes_cannot_hide_a_staged_credential(self):
        self.write(".gitattributes", "*.md binary\n")
        self.write("notes.md", "sk-" + "synthetic" * 3)
        self.git("add", ".gitattributes", "notes.md")
        result = self.check_export()
        self.assertEqual(result.returncode, 1)
        self.assertIn("'notes.md'", result.stderr)

    def test_design_must_be_a_tracked_regular_file(self):
        blob = self.git("rev-parse", ":DESIGN.md")
        self.git("update-index", "--cacheinfo", f"120000,{blob},DESIGN.md")

        result = self.check_export()

        self.assertEqual(result.returncode, 1)
        self.assertIn("DESIGN.md must be tracked as a regular file", result.stderr)
