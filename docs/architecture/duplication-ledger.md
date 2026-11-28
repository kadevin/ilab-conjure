# Duplication Ledger — ilab-conjure

Every entry: what is duplicated, evidence (file:line), who really uses it, can it be deleted. Excluded by policy: fork signature/update system (launcher Ed25519, packaging updater scripts) and Windows compatibility layers (`windows_files.py`, `file_permissions.py`) — these are the fork's reason to exist.

## D1. Two parallel generation execution paths — the central duplication

**What**: the canonical plan-based pipeline (`generation/resolver+service` → `providers/adapters` → `ExecutionPlanImageClient`) coexists with the legacy direct-client pipeline (`auth_routing` picks one of the four client classes → `executor._execute_stored_task` → `executor_transport` retries). `_LegacyClientAdapter` (`execution_plan_client.py:17`) literally adapts legacy clients back into the plan interface — proof the migration was started and never finished.

**Evidence**:
- legacy path: `executor.py:88` `_execute_stored_task` (567 more lines), invoked from `queue_runtime.py:934`; client selection in `auth_routing.py:258-276`
- canonical path: `execution_plan_client.py` + `queue_runtime.py:552-554` (`execution_plan_from_snapshot`)
- duplicated constants: `DEFAULT_API_MODE`/`DEFAULT_API_IMAGES_CONCURRENCY` in both `auth_routing.py:18-22` and `executor_transport.py:28-29`; `_normalize_api_mode` in both `auth_routing.py:31` and `executor_transport.py:39`; `PROMPT_FIDELITY_MODES`/`DEFAULT_PROMPT_FIDELITY` in `app.py:211-212` **and** `executor_transport.py:35-36`
- prompt-fidelity/transport prompt resolution implemented once in `executor.py:127-160` and again inside `_LegacyClientAdapter` + `transparency.py`

**Who uses it**: all image generation in the webui goes through `execute_task` → `_execute_stored_task` (legacy) whenever a stored task has no `generation_snapshot`; tasks with snapshots use the plan path. The CLI (`cli.py`) uses `CodexImageClient` directly and is untouched by either.

**Can it be deleted**: the legacy path cannot be deleted *today* — it is the live execution path. The correct move is finishing the migration: make every task carry a generation snapshot at submit time (infrastructure exists: `_apply_api_execution_snapshot` in `auth_routing.py:199`), then delete `executor.py`/`executor_transport.py`/`_LegacyClientAdapter` (~1,300 lines). The four client classes themselves must **stay** — `providers/codex.py`, `providers/openai.py`, `providers/t8.py` build on them.

## D2. History backup × user-config backup — 8,400 lines of parallel implementation

**What**: two complete copies of the same chunked-upload, job-machine, zip-archive, validation, rollback pipeline.

| History | Lines | User-config | Lines |
|---|---|---|---|
| history_backup_export.py | 1175 | user_config_backup_export.py | 575 |
| history_backup_import.py | 2029 | user_config_backup_import.py | 1628 |
| history_backup_format.py | 412 | user_config_backup_format.py | 321 |
| history_backup_validation.py | 248 | user_config_backup_validation.py | 406 |
| history_backup_plan.py | 633 | user_config_backup_components.py | 573 |

**Evidence of divergence on the same semantic**: `_validated_json_body` in `routes/history_backup.py:331` uses `_bounded_chunk_body`; in `routes/user_config_backup.py:254` the same function hand-rolls the byte loop inline. Error codes differ only by prefix (`backup_request_too_large` vs `user_config_backup_request_too_large`).

**Who uses it**: both are live user-facing features (`routes/history_backup.py`, `routes/user_config_backup.py`; frontend `history-backup.ts`, `user-config-backup.ts`). Neither copy is dead.

**Can it be deleted**: no — but ~60-70% is factorable: zip member validation, chunked-upload session state machine, bounded body reading, rollback journaling, fingerprint/manifest parsing are domain-independent. Estimated net deletion after factoring: 2,500-3,500 lines [推断]. Risk: high test coverage exists (`test_backup_restore_regressions.py` etc.) which makes this the *safest large refactor* in the repo.

## D3. `settings_store.py` legacy re-export hub

**What**: `settings_store.py` re-exports dozens of underscore-private names from `color_settings`, `prompt_snippets`, `prompt_templates` (settings_store.py:9-70+) purely so old import paths keep working; aliases `ApiSettings = ProviderSettings` at `settings_store.py:308` **and** `provider_settings.py:629`.

**Who uses it**: real callers import from it: `app.py`, `auth_routing.py`, `context.py`, `routes/settings.py`, `standard_storage.py`, `user_config_backup_components.py` — but most of those import only the genuine owners (`WebUISettings`, `AuthSettings`). The private re-exports are used by **nobody except the contract test itself** — `tests/test_webui_refactor_contract.py:85-108` asserts the legacy import paths exist, i.e. the test pins the shim in place with no production consumer. Grep evidence: no non-test file imports `_color_palette_css` or `_normalize_hex_color` from `settings_store`.

**Can it be deleted**: yes, mechanically. Delete the re-export blocks, migrate the handful of genuine imports to their owner modules, delete the legacy-pinning assertions in the contract test (they test wording, not behavior). Same for the double `ApiSettings` alias — pick `provider_settings.py` as the owner.

## D4. `client.py` facade + private-name re-exports

**What**: `client.py` re-exports underscore-privates `_format_codex_usage_limit_error`, `_format_reset_seconds`, `_response_body_text`, `_usage_limit_error` from `client_errors` (client.py:3-9) but does **not** include them in `__all__` — dead imports. Meanwhile 24 files import through the facade while 15 files import the client modules directly (evidence: grep of import styles, both lists in survey transcript) — two conventions for the same thing.

**Can it be deleted**: facade itself is fine (single entry point is a reasonable convention); the dead private imports are trivially deletable. The dual convention should be normalized to facade-only for webui/tests, direct for intra-core use.

## D5. QueueStorage JSON + SQLiteQueueStorage

**What**: two full implementations of queue persistence in one file (`queue_storage.py:21` and `:195`), no shared Protocol. Callers type the field as the union `QueueStorage | SQLiteQueueStorage` (`context.py:127`).

**Who uses it**: `create_app`/`TaskStorage` choose one; SQLite is the current default with JSON as the legacy migration source (`legacy_json_path` parameter). 

**Can it be deleted**: the JSON implementation is plausibly needed only as a migration reader [推断 — verify no config path still creates a fresh JSON queue]. If so, it can shrink to a read-only migrator (~50 lines) and the union type disappears. Migration test coverage exists in queue storage tests.

## D6. Triple input-image-reference subsystems

**What**: `reference_files.py` (885) vs `reference_assets.py` (489) vs gallery refs — three parallel concepts of "image the user attaches", each with own storage, metadata, routes, frontend modules; reconciled at execution time by `reference_image_order.py` and `executor_inputs.py` (`_resolve_reference_files`, `_resolve_reference_assets`, `_resolve_gallery_refs`).

**Can it be deleted**: no — three distinct user-facing features (documents-as-context, reusable image library, gallery reuse). But the storage patterns (atomic metadata writes, capability checks, thumbnail handling) are factorable; and `reference_file_capabilities.py`/`reference_file_policy.py` overlap in responsibility [推断: needs closer read before refactoring].

## D7. Frontend: model knowledge duplicated across the API boundary

**What**: `frontend/src/gpt-image-models.ts` hardcodes `["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"]` — byte-identical semantics to `generation/catalog.py:376` `GPT_IMAGE_MODEL_IDS` — despite the server exposing a full generation catalog API consumed elsewhere (`generationCatalog` in state.ts).

**Can it be deleted**: yes — derive from `generationCatalog`; deletes a whole class of version-skew bugs. Small but emblematic.

## D8. i18n dictionaries: 12 locale files × ~1,400 keys hand-mirrored

**What**: `frontend/src/i18n/*.ts` — e.g. `vi.ts`, `zh-cn.ts`, `en.ts` each exactly 1,402 keys (grep count of key patterns), `zh-tw`/`zh-hk` 1,302-1,306. 18k lines total. No codegen, no key-completeness check at build time [推断: typecheck may enforce completeness if dictionaries share a type — verify; even so, no missing-key runtime fallback audit].

**Can it be deleted**: no, it's product content. Governance angle: generate locale files from one schema, or add a build-time key-parity check; not a deletion candidate.

## D9. `webui/atomic_files.py` compat re-export

**What**: 4-line re-export shim of `codex_image/atomic_files.py` with docstring "Compatibility imports".

**Who uses it**: `settings_store.py:8` and others import `.atomic_files` — since they live in the same package, the shim is how they reach the parent. **Not** dead, but the indirection is gratuitous: callers can import `codex_image.atomic_files` directly. Deletable by migrating ~10 import sites.

## D10. Orphaned helpers in `app.py`

**What**: `app.py` still carries `_build_image_request_payload` (:746), `_slim_request_payload` (:763), `_redact_request_data` (:788), `_save_uploads` (:802), `_save_reference_assets` (:815), `_dedupe_reference_assets` (:833), `_prompt_guard_context` (:716), `_model_prompt_for_fidelity` (:733) — module-level helpers outside `create_app` whose logic overlaps what `routes/generation.py` now does [推断: some may still be called from routes via `app` module import — verify per-symbol references before deletion; `routes/generation.py` imports several].

**Who uses it**: needs per-symbol `lsp` reference scan at refactor time; several are re-imported by `routes/generation.py` through the app module — itself a layering smell (routes depending on the composition root).

## Non-duplications (do not touch)

- launcher Ed25519 signed-update system, `packaging/*/Update WebUI Portable.*` — fork release infrastructure.
- `windows_files.py`, `file_permissions.py` — Windows compat, fork-critical.
- The four client classes — shared transport implementation for both execution paths; survive D1 cleanup.
- `Start WebUI.command/.bat` root scripts — user-facing entry points for source checkouts.
