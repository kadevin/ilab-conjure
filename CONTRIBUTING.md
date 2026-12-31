# Contributing

## Development checks

Keep changes focused. Use a [project-local environment](README.en.md#install)
with a security-supported Python patch release and the Node version in
[`.node-version`](.node-version). Leave system runtimes unchanged. Install
frontend dependencies with `npm ci` and run the relevant checks.

```bash
.venv/bin/python -m unittest discover -s tests -v
python -m tests.frontend_runner
python -m tests.frontend_runner ux_recovery.test.ts
python -m tests.frontend_runner tests.test_webui_static_layout.WebUIStaticLayoutTests.test_orientation_events_preserve_requested_direction
npm run check:webui
```

Include regenerated assets under `codex_image/webui/static/` with TypeScript
and CSS changes. After staging, run `python scripts/check-public-export.py`.
It checks the Git index, including force-added files, using staged content.
Keep [DESIGN.md](DESIGN.md) tracked. Review the staged diff for credentials,
private paths, local agent rules, inputs, outputs, task databases and logs.
Keep all of these out of commits.

The [frontend runner](tests/frontend_runner.py) discovers pure `*.test.ts` and
`*.test.cjs` suites and inline Node tests marked with `@frontend_test`.
Local unittest discovery includes them automatically. Keep legacy module
entrypoints working without adding duplicate wrappers. [CI](.github/workflows/ci.yml)
runs pure suites once in the WebUI job and sets `ILAB_SKIP_PURE_FRONTEND_TESTS=1`
in the Python matrix. Tests using the real backend catalog or reference-file
policy still run on each Python version.

Maintain one source of expectations per contract. See
[test_generation_catalog.py](tests/test_generation_catalog.py) for model lists,
[test_webui_static_pwa.py](tests/test_webui_static_pwa.py) for asset URLs and
[test_release_contracts.py](tests/test_release_contracts.py) for action pins.
Keep [module and bootstrap](tests/test_webui_static_architecture.py),
[short-height layout](tests/test_webui_static_short_height.py) and
[retired account](tests/test_legacy_account_pool_removed.py) checks together
in their respective suites.
Preserve retention and compatibility scenarios when sharing fixtures. Assert
codec payload fields independently so errors in a shared builder can fail tests.

## Browser checks

```bash
npx --no-install playwright install chromium
QA_PYTHON=.venv/bin/python npm run test:browser
```

The [Chromium runner](scripts/check-browser-ci.mjs) lists the automated cases
and manages its own loopback fixture. For manual acceptance, start
`.venv/bin/python -m tests.browser_fixture` and open the
[fixture index](http://127.0.0.1:18792/qa) in the in-app browser. Use a
dedicated origin with synthetic data only. The harness removes service workers
and caches there, reloads if needed and disables PWA registration. Stop it with
Ctrl+C to clean up temporary files.

Run affected pages individually, including the full layout and settings suites
when CI covers only a subset. Check each JSON report for `passed: true`
and treat startup errors, unhandled rejections and failed resources as failures.
Prompt paste also requires zero unexpected requests. For history comparisons,
pass `--baseline-bundle PATH` and open `/qa/history?variant=baseline`.
`tests.history_browser_fixture` remains an alias.

The layout and feedback suites simulate coarse-pointer styles and interaction
states. Model discovery uses synthetic replies. Test native touch and pointer
events, offline PWA behavior and provider connectivity separately when affected.

For API key autofill, use a separate Chrome or Edge profile with synthetic
credentials saved for the fixture origin. Reproduce autofill on the previous
version at `/qa-app` or record the coverage gap. Verify that new and existing
editors stay empty before and after focus and reopening. Check typing, pasting,
press-to-reveal masking and cancellation without saving. Never use or record
real credentials. Static attributes alone cannot establish autofill behavior.

## Dependency updates

```bash
pip-compile --generate-hashes --output-file=requirements-webui.txt --strip-extras pyproject.toml requirements-webui.in
pip-compile --allow-unsafe --generate-hashes --output-file=requirements-build.txt --strip-extras requirements-build.in
```

Restore `--require-hashes` on both locks. Keep `colorama` unconditional in the
input for cross-platform hash generation and restore `; platform_system == "Windows"`
on the output pin for Click and the startup check. Synchronize the PEP 517
backend in `pyproject.toml` and `requirements-build.in`.

Audit both complete Python locks with `pip-audit --disable-pip --require-hashes -r FILE`
even if packages are installed. For the runtime lock, CI uses
`python scripts/audit_runtime.py` to include Windows pins on Linux and handle
the temporary Pillow exception. The [dependency audit](.github/workflows/dependency-audit.yml)
also checks the full npm lock including build dependencies and `launcher/Cargo.lock`
on dependency PRs and weekly. Assess warning reachability using the
[dependency security notes](docs/dependency-security.md).

## Releases

Merging to `main` runs CI only. Both [Portable Release](.github/workflows/release-portable.yml)
entry points require successful CI on the exact commit before packaging.

- Push its `vMAJOR.MINOR.PATCH` tag to trigger a release.
- For a manual run, use the full commit SHA as `ref` and its existing version
  tag as `release_tag`. A blank tag enables detection. An untagged commit
  produces development artifacts only.

Include fixes in the candidate commit. Reruns use the original commit. Never
move a published tag. Release notes must use the exact Markdown version section
and have no draft marker. The legacy “本版详情” marker is optional.

Before upload, `scripts/check-package-smoke.py` checks the final ZIP/DMG checksum,
bundled Python and dependencies, codecs and isolated server routes. Launch every
supported native package and [test its update path](README.en.md#app-packages).
Check user confirmation, signatures and hashes for macOS and portable updates,
manual replacement for standard Windows ZIPs, and preservation of user data.
Quit the old instance before replacing files. Check that portable updates
preserve `data/` and back up replaced files in `.backup/`.
On dependency failure, check connectivity or use a complete package. Preserve
settings, gallery and task data during recovery.

`scripts/publish-release.py` signs manifests before external writes, uploads to
a draft and verifies asset names, sizes and SHA-256 using the numeric draft ID.
The tag endpoint only returns published releases. Inspect failures before
retrying. A rerun can resume a draft but cannot overwrite a published release.
If publication or confirmation fails, check whether the write already succeeded.
GitHub CLI errors retain bounded, redacted stderr and are never retried automatically.

Confirm that `Upload GitHub release assets` succeeded and its summary shows
the expected tag, commit, release ID and verified asset count. An artifacts-only
run cannot confirm publication. Verify public downloads, checksums and the
signed update manifest for each platform.
