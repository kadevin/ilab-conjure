from __future__ import annotations

from importlib import import_module
from importlib.metadata import PackageNotFoundError
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import patch


installer = import_module("scripts.install-cli")
ROOT = Path(__file__).resolve().parents[1]


class InstallCLITests(unittest.TestCase):
    def test_staged_package_preserves_metadata_and_omits_webui(self) -> None:
        config = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
        direct = config["project"]["dependencies"]
        pins = installer.cli_dependencies(direct)
        with tempfile.TemporaryDirectory(prefix="conjure cli ") as temp:
            target = Path(temp) / "project"
            installer.stage_project(target, config, pins)
            staged = tomllib.loads((target / "pyproject.toml").read_text(encoding="utf-8"))
            self.assertEqual(staged["build-system"], config["build-system"])
            for field in ("name", "scripts", "requires-python", "license", "dynamic"):
                self.assertEqual(staged["project"][field], config["project"][field])
            self.assertEqual(staged["tool"]["setuptools"]["dynamic"], config["tool"]["setuptools"]["dynamic"])
            expected = [pin for pin in direct if pin.lower().startswith(("pillow==", "certifi=="))]
            self.assertEqual(len(expected), 2)
            self.assertEqual(staged["project"]["dependencies"], expected)
            self.assertFalse((target / "codex_image/webui").exists())
            self.assertTrue((target / "codex_image/__main__.py").is_file())
            self.assertTrue((target / "LICENSE").is_file())

    def test_missing_runtime_pin_fails_closed(self) -> None:
        for pins in (["Pillow==1"], ["certifi==1", "Pillow>=1"]):
            with self.subTest(pins=pins), self.assertRaises(ValueError):
                installer.cli_dependencies(pins)

    def test_refuses_global_or_full_install_but_allows_cli_updates(self) -> None:
        with patch.object(sys, "prefix", sys.base_prefix), patch("subprocess.run") as run:
            with self.assertRaisesRegex(SystemExit, "virtual environment"):
                installer.main()
            run.assert_not_called()
        with patch.object(installer, "distribution") as distribution:
            distribution.return_value.requires = ["certifi==1", "Pillow==1", "fastapi==1"]
            with self.assertRaisesRegex(SystemExit, "Refusing to replace"):
                installer.check_existing_install("ilab-conjure")
            distribution.return_value.requires = ["certifi==1", "Pillow==1"]
            installer.check_existing_install("ilab-conjure")

    def test_preflight_and_hash_checked_download_precede_offline_install(self) -> None:
        with (
            patch.object(sys, "prefix", "test-venv"),
            patch.object(installer, "distribution", side_effect=PackageNotFoundError),
            patch("subprocess.run") as run,
        ):
            installer.main()
            preflight, download, install = [call.args[0] for call in run.call_args_list]
            self.assertIn("--installer", preflight)
            self.assertIn("--require-hashes", download)
            self.assertIn(ROOT / "requirements-build.txt", download)
            self.assertIn(ROOT / "requirements-webui.txt", download)
            self.assertIn("--no-index", install)
            self.assertEqual(install[install.index("--find-links") + 1], download[download.index("--dest") + 1])
            self.assertTrue(all(call.kwargs["check"] for call in run.call_args_list))
            run.reset_mock()
            run.side_effect = [None, subprocess.CalledProcessError(1, download)]
            with self.assertRaises(subprocess.CalledProcessError):
                installer.main()
            self.assertEqual(run.call_count, 2)
