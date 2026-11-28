# Governance Backlog — ilab-conjure

Ranked by (total complexity reduction ÷ risk). Every item: goal, files, parallelism, regression guards, deletion candidates. Tiers reflect dependency order, not importance. Estimates in lines-of-code deleted/simplified are marked [推断] where not directly countable.

Current guardrail baseline (the gap is the story): `pyproject.toml` ruff config selects only `E9,F63,F7,F82` — syntax-level checks. No import-layer lint, no private-access lint, no type checking for the backend, no schema validation for metadata. Frontend has `tsc --noEmit` (`package.json` `check:webui`). Tests: 104 unittest files.

---

## Batch 1 — zero-behavior-change normalization (parallelizable, low risk)

These items are independent of each other; each can land alone.

### B1.1 Delete dead re-exports and the legacy shim lattice
- **Goal**: one import path per symbol. Delete dead private imports in `client.py:3-9`; migrate `webui` callers of `.atomic_files` to `codex_image.atomic_files` and delete the shim; migrate genuine `settings_store` imports to owner modules (`color_settings`, `prompt_snippets`, `prompt_templates`, `provider_settings`) and delete the re-export blocks; drop the duplicate `ApiSettings` alias at `settings_store.py:308` keeping `provider_settings.py:629`.
- **Files**: `client.py`, `webui/atomic_files.py`, `webui/settings_store.py`, ~15 importer files, `tests/test_webui_refactor_contract.py` (delete legacy-pinning assertions — they test import wording, not behavior).
- **Parallel with**: everything in Batch 1.
- **Guards**: add ruff rule or AST contract test asserting no module re-exports a name it does not define (allowlist `client.py`, `providers/__init__.py`).
- **Deletion**: ~150 lines + one module.

### B1.2 Deduplicate shared constants/normalizers
- **Goal**: single definition of `DEFAULT_API_MODE`, `DEFAULT_API_IMAGES_CONCURRENCY`, `MIN/MAX_API_IMAGES_CONCURRENCY`, `_normalize_api_mode`, `_normalize_api_images_concurrency` (currently in both `auth_routing.py` and `executor_transport.py`); `PROMPT_FIDELITY_MODES`/`DEFAULT_PROMPT_FIDELITY` (in both `app.py:211-212` and `executor_transport.py:35-36`); `utc_now` imported through `.storage` in some modules (`app.py:119`, `cancellation.py:5`, `executor.py:54`) though defined in `storage_utils.py`.
- **Files**: `auth_routing.py`, `executor_transport.py`, `app.py`, `executor.py`, `cancellation.py`, `events.py`.
- **Guards**: extend contract test — constants defined exactly once (AST scan for duplicate module-level assignments).
- **Deletion**: ~40 lines; kills a drift class (the two copies can silently diverge).

### B1.3 Break the `history_query ↔ task_index` cycle
- **Goal**: move `TERMINAL_TASK_STATUSES` and the cursor codec (`encode_history_cursor`) into a leaf module (e.g. `history_types.py`); `task_index` and `history_query` both import the leaf. Delete the function-body runtime imports at `history_query.py:356,449`.
- **Files**: `task_index.py`, `history_query.py`, new `history_types.py` (~30 lines).
- **Guards**: import-lint (ruff `TID252`/custom AST test) asserting webui storage modules form a DAG; add cycle check to `tests/test_webui_refactor_contract.py` as a *behavioral* architecture test.
- **Risk**: low — pure moves; SQL behavior unchanged. Verify with `tests/test_webui_history*.py`.

### B1.4 Frontend: derive model knowledge from the catalog API
- **Goal**: delete the hardcoded list in `gpt-image-models.ts`; answer `isGptImageModel` from `state.generationCatalog` (already fetched).
- **Files**: `gpt-image-models.ts` + its 14 importers.
- **Guards**: existing `tests/frontend/*.test.ts` runner; add one test asserting the frontend has no literal `gpt-image-2.5` string outside types.
- **Risk**: low; catalog is fetched at boot [推断: verify boot ordering — if catalog can lag, gate rendering on it].

### B1.5 Untangle the provider/model-selection frontend cycles
- **Goal**: break `model-selection ↔ provider-selection` and the three-file cycle by extracting shared types/pure functions into a leaf module.
- **Files**: `model-selection.ts`, `provider-selection.ts`, `model-parameter-drafts.ts`.
- **Guards**: add a dependency-cruise or simple AST import-cycle check to `check:webui`.
- **Risk**: low-medium — type-only in parts; behavior preserved if extraction is pure moves.

---

## Batch 2 — factor the backup duplication (high value, medium risk, well-tested)

### B2.1 Extract shared backup infrastructure
- **Goal**: one implementation of: zip member validation, chunked-upload session state machine, bounded body reading, job registry, rollback journaling, manifest/fingerprint framing. History-backup and user-config-backup become two thin domain layers over it.
- **Files**: the 10 modules listed in duplication-ledger D2 + both routes files; new `webui/backup_core/` package.
- **Dependencies**: none within Batch 1; internally sequential (extract → migrate history → migrate user-config).
- **Guards**: existing `test_backup_restore_regressions.py`, `test_backup_prompt_roundtrip.py`, user-config backup tests — they are the contract. Add a round-trip fuzz test (random task sets) if coverage gaps appear.
- **Deletion**: 2,500-3,500 lines net [推断] — largest single complexity reduction available.

### B2.2 Unify backup route helpers
- **Goal**: `_validated_json_body`, `_bounded_chunk_body`, `_integer_header`, `_require_accepting_jobs` exist in near-copy form in both `routes/history_backup.py` and `routes/user_config_backup.py` — move to `backup_core` with parameterized error-code prefix.
- **Parallel with**: B2.1 (same PR or immediate follow-up).

---

## Batch 3 — finish the generation-pipeline migration (highest structural value, highest risk)

### B3.1 Snapshot-at-submit for every task
- **Goal**: every submitted task gets a `generation_snapshot` at enqueue time (infrastructure exists: `generation/snapshot.py`, `_apply_api_execution_snapshot` `auth_routing.py:199`), not lazily at first execution.
- **Files**: `routes/generation.py`, `auth_routing.py`, `generation_request.py`.
- **Guards**: contract test — after submit, stored metadata contains a valid snapshot deserializable by `execution_plan_from_snapshot`. Provider fixture runner (`scripts/run-webui-provider-fixture.py`) as integration check.
- **Risk**: medium — changes what is persisted; old tasks without snapshots still need the lazy path until they drain.

### B3.2 Delete the legacy execution path
- **Goal**: once B3.1 lands and `test_legacy_provider_adapters.py` passes against pure plan execution, delete `executor.py` (654), `executor_transport.py` (314), `_LegacyClientAdapter` in `execution_plan_client.py` (~70), `executor_inputs.py`/`executor_progress.py` merged into the plan executor, and the client-selection logic in `auth_routing.py:258-276`.
- **Files**: above + `queue_runtime.py` simplification (`execute_task` no longer chooses paths).
- **Depends on**: B3.1, B1.2.
- **Guards**: `test_legacy_provider_adapters.py` rewritten as plan-execution contract tests; `test_client.py` still guards the four clients (they stay as adapter transport).
- **Deletion**: ~1,300-1,600 lines. The single biggest *structural* win: one execution semantics instead of two.

### B3.3 Normalize provider transport composition
- **Goal**: gemini adapter stops using `UrllibTransport` directly (`gemini.py:203`); all adapters receive transport construction through one injection point, so cancellation (`httpx_transport` scopes) applies uniformly.
- **Files**: `providers/gemini.py`, `providers/registry.py`, `network_egress.py:404`.
- **Depends on**: nothing; parallel with B3.1/B3.2 but touches adjacent code — sequence after B3.2 to avoid churn.
- **Guards**: `test_gemini_image_protocols.py`, `test_webui_cancellable_transport.py`.

---

## Batch 4 — state ownership hardening

### B4.1 Task metadata schema
- **Goal**: a `TaskMetadata` pydantic/dataclass schema as the single write contract for `TaskStorage.write_metadata`; the 9 writer modules stop free-form dict mutation. Generated-response shaping (`task_metadata.py`/`task_enrichment.py`) reads the same type.
- **Files**: `storage.py`, `task_metadata.py`, all writers in state-ownership §1.
- **Guards**: storage round-trip tests already exist; add schema-validation failure tests. This makes `metadata["x"]` KeyError classes of bugs compile-time/checkable.
- **Risk**: medium-high — touches every writer; stage it: introduce schema with `extra=allow`, then tighten.

### B4.2 Queue persistence Protocol + JSON migration-only shrink
- **Goal**: define `QueueStorageProtocol`; reduce JSON `QueueStorage` to a read-only migrator if no fresh-install path uses it [推断 — verification step is part of the task]; delete the union type at `context.py:127`.
- **Files**: `queue_storage.py`, `context.py`, `app.py`.
- **Guards**: queue storage tests; add property test: same operation sequence on both implementations yields same state (while both exist).

### B4.3 Frontend state ownership
- **Goal**: incrementally carve `WebUIState` into owned slices — start with task-list state (already has `task-list-model.ts`) and notification state — with mutation functions exported beside the data, and delete the `[key: string]: any` index signature (`state.ts:6`) which currently defeats all typechecking.
- **Files**: `state.ts`, the 83 importers (incremental; start with the 9 files that mutate).
- **Guards**: `tsc` strictness already on; removing the index signature will surface every undocumented field — that *is* the audit.
- **Risk**: medium — wide blast radius, do in slices.

---

## Batch 5 — enforceable architecture (ongoing, cheap, high leverage)

### B5.1 Import-layer lint
- ruff `flake8-tidy-imports`/custom AST test encoding: `webui` may not import `codex_image.client`/`http*` directly after B3.2 (must go through generation/); `generation` may not import `webui`; `providers` may not import `webui`. Start as a contract test like the existing refactor-contract test — no new tooling needed.
### B5.2 Private-access lint
- After B1.x lands, enable `SLF001` (or AST equivalent) for cross-module private imports — currently impossible: `app.py` imports 8 privates from `queue_runtime`/`auth_routing`/`recovery`, `storage.py` imports 12 from `task_card_projection`. Either rename to public or re-home.
### B5.3 Logging governance
- Only 2 webui modules use `logging`; 6 use `print`. Decide: one `logging.getLogger("ilab conjure.<module>")` convention, launcher captures stdout anyway. Low value, do opportunistically.
### B5.4 i18n key-parity check
- Build-time script asserting all locale files have identical key sets (current drift: 1402 vs 1302 keys). Cheap AST/text check in `check:webui`.

---

## Coverage of the required governance surfaces

| Surface | Where addressed |
|---|---|
| UI components / business logic separation | B1.5, B4.3, B1.4 |
| Domain models | B4.1, B3.x (GenerationCommand already canonical) |
| API contracts | B2.x (backup API), B5.1; generation catalog API is the model to copy |
| State management | B4.x, state-ownership.md |
| Data access & caching | B4.2, queue_snapshot_cache already disciplined |
| Config & env vars | B1.2; env vars scattered (`CODEX_IMAGE_*`, `ILAB_CONJURE_*`, `WEB_CONCURRENCY`) — consider a single `env.py` registry [推断: ~10 vars, low priority] |
| Error handling & retry | B3.x unifies retry into one path; `http_connection.py` already canonical |
| Logging | B5.3 |
| Permissions/auth | already the cleanest area; no action |
| Naming & directory structure | B1.x; consider `webui/storage/` subpackage after Batch 4 [推断: big-bang moves not worth it before then] |
| Utility functions | B1.2, D9/D10 cleanup |
| Tests/build toolchain | B5.x; contract tests already exist as a pattern to extend |

## Suggested first batch (concrete)

Land in this order, each independently revertable:
1. **B1.3** (cycle break) — smallest, proves the contract-test-as-architecture-guard pattern.
2. **B1.1** (shim deletion) — pure deletion, immediate readability win.
3. **B1.2** (constant dedup) — touches few files, kills drift class.
4. **B1.4 + B1.5** (frontend, parallel with 1-3, different reviewer surface).
5. Then evaluate Batch 2 with the proof pattern established.
