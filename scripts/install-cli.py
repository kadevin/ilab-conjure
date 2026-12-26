"""Install the Codex CLI in a dedicated virtual environment, using the project's locks."""
from __future__ import annotations

import json
from importlib.metadata import PackageNotFoundError, distribution
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
CLI_PACKAGES = {"certifi", "pillow"}


def cli_dependencies(requirements: list[str]) -> list[str]:
    pins = {}
    for pin in requirements:
        name, _, version = pin.partition("==")
        if name.lower() in CLI_PACKAGES and version:
            pins[name.lower()] = pin
    if pins.keys() != CLI_PACKAGES:
        raise ValueError("Missing exact CLI dependency pins in pyproject.toml")
    return list(pins.values())


def check_existing_install(name: str) -> None:
    try:
        installed = distribution(name)
    except PackageNotFoundError:
        return
    if {pin.partition("==")[0].lower() for pin in installed.requires or []} != CLI_PACKAGES:
        raise SystemExit(f"Refusing to replace an existing {name} installation. Use a separate CLI virtual environment.")


def stage_project(directory: Path, config: dict, dependencies: list[str]) -> None:
    """Build the same distribution and entry point without WebUI modules or assets."""
    project = config["project"]
    tables = {
        "build-system": config["build-system"],
        "project": {
            "name": project["name"],
            "description": "Codex image generation and editing CLI.",
            "requires-python": project["requires-python"],
            "license": project["license"],
            "dynamic": ["version"],
            "dependencies": dependencies,
        },
        "project.scripts": project["scripts"],
        "tool.setuptools.dynamic.version": config["tool"]["setuptools"]["dynamic"]["version"],
    }
    # The selected metadata only contains strings and lists of strings.
    lines = []
    for section, fields in tables.items():
        lines.append(f"[{section}]")
        lines.extend(f"{key} = {json.dumps(value, ensure_ascii=False)}" for key, value in fields.items())
    directory.mkdir()
    (directory / "pyproject.toml").write_text("\n".join(lines) + "\n", encoding="utf-8")
    shutil.copyfile(ROOT / "LICENSE", directory / "LICENSE")
    shutil.copytree(ROOT / "codex_image", directory / "codex_image",
                    ignore=shutil.ignore_patterns("webui", "__pycache__"))


def main() -> None:
    if sys.prefix == sys.base_prefix:
        raise SystemExit("Create a dedicated virtual environment and run this script with its Python.")
    subprocess.run([sys.executable, ROOT / "codex_image/runtime_security.py", "--installer"], check=True)
    # Older interpreters need the preflight diagnostic before importing tomllib.
    import tomllib

    config = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    check_existing_install(config["project"]["name"])
    dependencies = cli_dependencies(config["project"]["dependencies"])
    pip = [sys.executable, "-m", "pip"]
    with tempfile.TemporaryDirectory(prefix="conjure-cli-") as work:
        project = Path(work) / "project"
        wheels = Path(work) / "wheels"
        stage_project(project, config, dependencies)
        # Let pip select and verify platform wheels from the two existing locks.
        subprocess.run([
            *pip, "download", "--require-hashes", "--only-binary=:all:", "--dest", wheels,
            "-c", ROOT / "requirements-build.txt", "-c", ROOT / "requirements-webui.txt",
            *config["build-system"]["requires"], *dependencies,
        ], check=True)
        # pip's isolated build keeps setuptools out of the runtime environment.
        subprocess.run([*pip, "--isolated", "install", "--no-index", "--find-links", wheels, project], check=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        raise SystemExit(exc.returncode) from None
