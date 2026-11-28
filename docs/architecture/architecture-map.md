# Architecture Map — ilab-conjure (Tran314 fork)

Survey date: 2026-11-28. Scope: commit `ff8917c` (`Prepare fork patch release v0.9.10`). Method: AST import scan + manual reading of every module listed below. All line counts from `wc -l`.

## 1. System shape

```
┌─────────────────────────────────────────────────────────────────┐
│ launcher/ (Rust, tray icon, signed update)  packaging/ scripts/ │
└──────────────┬──────────────────────────────────────────────────┘
               │ spawns / wraps
┌──────────────▼──────────────────────────────────────────────────┐
│ codex_image/webui/  (FastAPI app, ~28.6k lines Python,          │
│  71 modules + routes/ + frontend/src 173 TS files, 45k lines)   │
│   ├── routes/          HTTP surface (13 register_* modules)     │
│   ├── queue runtime    queue_runtime/executor/executor_*        │
│   ├── storage          storage/task_index/history_* etc.        │
│   └── frontend/src     TypeScript SPA, esbuild → static/app.js  │
├─────────────────────────────────────────────────────────────────┤
│ codex_image/generation/  canonical model catalog + binding      │
│   resolver + GenerationService (plan → execute)  (~1k lines)    │
├─────────────────────────────────────────────────────────────────┤
│ codex_image/providers/   protocol adapters × parameter codecs   │
│   (codex/openai/gemini/t8 × images/responses)  (~2k lines)      │
├─────────────────────────────────────────────────────────────────┤
│ codex_image/ root: four HTTP clients (codex/openai ×            │
│   images/responses), auth, http transports, CLI                 │
└─────────────────────────────────────────────────────────────────┘
```

## 2. Backend modules (`codex_image/` root, 4.3k lines)

| Module | Lines | Responsibility | Public interface | Deep/Shallow |
|---|---|---|---|---|
| `cli.py` | 168 | `codex-image generate/edit` CLI | `main()`, `build_parser()` | Deep (thin, delegates) |
| `client.py` | 45 | Pure re-export facade of the four clients + types | `__all__` | **Shallow** — pure indirection |
| `client_types.py` | 269 | Shared constants, `ImageResult`, `ResponsesInputFile`, redaction helpers | constants + dataclasses | Deep |
| `client_errors.py` | 61 | Usage-limit error formatting | 4 functions | Deep |
| `codex_responses_client.py` | 666 | ChatGPT-Codex OAuth → Responses API client (`CodexImageClient`) | `build_payload`, `generate`, `edit_image` | Deep |
| `codex_images_client.py` | 208 | Codex OAuth → Images API; **subclasses `OpenAIImagesImageClient`** | same shape | Medium |
| `openai_images_client.py` | 563 | OpenAI-compatible Images API client (also used by `t8` provider) | `OpenAIImagesImageClient` + payload builders | Deep |
| `openai_responses_client.py` | 302 | OpenAI-compatible Responses API client | `OpenAIResponsesImageClient` | Deep |
| `auth.py` | 212 | Codex OAuth token load/refresh, file locking, JWT claims | `load_auth_state`, `refresh_auth_state` | Deep — single authority for tokens |
| `http.py` | 357 | `Transport` protocol, `UrllibTransport`, redirect handlers, response limits | `Transport`, `UrllibTransport`, `HTTPResponse` | Deep |
| `httpx_transport.py` | 396 | `HttpxTransport` + cancellation scopes bridging sync clients into asyncio | `HttpxTransport`, `cancellable_http_request_scope` | Deep |
| `http_connection.py` | 91 | Connection-retry diagnosis (`transport_failure`, `stream_with_connection_retries`) | 3 functions | Deep |
| `prompt_guard.py` | 253 | Prompt-fidelity instruction building/parsing | `build_prompt_guard_instructions` etc. | Deep |
| `raster_validation.py` | 123 | PNG/JPEG/WEBP magic-byte validation | validators | Deep |
| `asset_urls.py` / `asset_dns.py` | 84/72 | Fake-IP (clash/mihomo) asset host resolution | small | Deep |
| `atomic_files.py` | 76 | `atomic_write_bytes/text`, `_fsync_parent` | 3 functions | Deep — canonical; `webui/atomic_files.py` is a correct re-export of it |
| `file_permissions.py` / `windows_files.py` | 35/175 | POSIX/Windows permission hardening — **fork feature, do not delete** | platform helpers | Deep |
| `version.py` | 4 | `APP_VERSION` — single source | 1 constant | Deep |

## 3. `codex_image/generation/` (~1k lines) — the canonical generation pipeline

| Module | Lines | Responsibility |
|---|---|---|
| `types.py` | — | `GenerationCommand`, `GenerationResult`, `ModelManifest`, `GeneratedAsset`; note `legacy_compat_parameters` field (`types.py:123`) is the seam where the legacy client path leaks in |
| `catalog.py` | ~400 | Canonical model manifest registry (`GPT_IMAGE_MODEL_IDS`, parameter definitions) — **SSOT for model metadata** |
| `resolver.py` | — | `BindingResolver`: command + provider bindings → `ExecutionPlan` |
| `service.py` | — | `GenerationService.execute/preview`, `redacted_protocol_request` |
| `snapshot.py` | — | Serialize/deserialize execution plans for queue persistence (`generation_snapshot`/`execution_plan_from_snapshot`) |
| `errors.py` | — | `GenerationProviderError`, sanitization |

Depth: **deep module** — small interface (resolve/execute/snapshot), hides codecs/adapters. This is the target architecture; the problem is it does not cover the whole execution surface (see duplication-ledger, item D1).

## 4. `codex_image/providers/` (~2k lines)

| Module | Lines | Responsibility |
|---|---|---|
| `contracts.py` | 95 | `ProtocolAdapter`/`ParameterCodec` protocols, `ExecutionPlan`, `ProviderConnection` (+ invariant validation in `__post_init__`) |
| `registry.py` | 86 | `ProviderRegistry` + `default_registry()` wiring all profiles |
| `codex.py` | 112 | `CodexImagesAdapter`/`CodexResponsesAdapter` — **wrap the root-level clients** |
| `openai.py` | 189 | OpenAI adapters + `image_results_to_generation` |
| `gemini.py` | 272 | Gemini generateContent + Change2Pro adapters (uses `UrllibTransport` directly, `gemini.py:203`) |
| `t8.py` | 201 | T8 (relay) images adapter — subclasses/reuses `OpenAIImagesImageClient` |
| `codecs/` | 541 | gpt_image + gemini_image parameter codecs |
| `transparency.py` | 56 | Transparency-mode prompt/background resolution |
| `result_assets.py` | 291 | Result asset extraction/decoding |
| `capabilities.py` / `auth.py` | 64/28 | Provider capability + auth helpers |

## 5. `codex_image/webui/` (~28.6k lines in 71 flat modules)

### 5a. Entry & wiring
| Module | Lines | Responsibility | Notes |
|---|---|---|---|
| `app.py` | 863 | `create_app`, lifespan, static/index routes, **plus** a block of orphaned helpers (`_build_image_request_payload`, `_slim_request_payload`, `_save_uploads`…) | `__getattr__` lazy singleton (`app.py:857`); duplicates constants `PROMPT_FIDELITY_MODES`/`DEFAULT_PROMPT_FIDELITY` (`app.py:211-212` vs `executor_transport.py:35-36`) |
| `server.py` | — | uvicorn bootstrap | thin |
| `context.py` | 214 | `WebUIContext` god-object: 40+ fields, mirrors every field onto `app.state` (`install_on_app_state`, context.py:155-214) | **Shallow** — pure dependency bag, no invariants |
| `routes/` | ~13 files | HTTP endpoints registered via `register_*_routes(app, ctx)`; routes reach directly into storages/services | medium depth |

### 5b. Queue & execution
| Module | Lines | Responsibility |
|---|---|---|
| `queue.py` | 214 | `QueueChannel`, `QueueManager` worker supervision, error taxonomy (`QueueTaskError`, `NonRetryableTaskError`) |
| `queue_storage.py` | 496 | `QueueStorage` (JSON) **and** `SQLiteQueueStorage` — two implementations of the same queue persistence |
| `queue_runtime.py` | 1091 | Worker loops, channel claiming, `execute_task`, retry/shutdown recovery — the real queue brain |
| `executor.py` | 654 | `_execute_stored_task`: the **legacy direct-client execution path** |
| `executor_transport.py` | 314 | HTTP retry/timeout/SSE-debug for the legacy path; duplicates constants from `auth_routing.py` |
| `executor_inputs.py` / `executor_progress.py` | 257/— | input resolution, progress restoration |
| `execution_plan_client.py` | 243 | `ExecutionPlanImageClient` + `_LegacyClientAdapter` — bridge from plan-based to legacy-client execution |
| `cancellation.py` | — | `finalize_task_cancellation` |
| `recovery.py` | 386 | startup recovery: orphaned running tasks, legacy dir migrations |

### 5c. Storage cluster
| Module | Lines | Responsibility |
|---|---|---|
| `storage.py` | 1238 | `TaskStorage` — metadata.json per task + owns `SQLiteTaskIndex` writes; also restore/rollback journaling |
| `task_index.py` | 1125 | `SQLiteTaskIndex` — SQLite projection of task metadata for sidebar/history queries |
| `history_query.py` | 988 | `HistoryQueryService` — SQL queries over the index (**circular with task_index**, see dependency-graph) |
| `history_organizer.py` | 495 | Tag/organization metadata |
| `gallery_storage.py` | 853 | Gallery items/categories |
| `reference_files.py` / `reference_assets.py` | 885/489 | Reference file & asset storage, two parallel subsystems |
| `queue_snapshot_cache.py` / `state_sync.py` / `events.py` | —/—/233 | SSE snapshot fan-out with revision clock |
| `storage_utils.py` / `task_metadata.py` / `task_enrichment.py` / `task_outputs.py` / `task_card_projection.py` | —/—/457/1264/229 | helpers, response shaping, output records |

### 5d. Backup cluster — the largest duplication surface
| History backup | Lines | User-config backup | Lines |
|---|---|---|---|
| `history_backup_export.py` | 1175 | `user_config_backup_export.py` | 575 |
| `history_backup_import.py` | **2029** | `user_config_backup_import.py` | **1628** |
| `history_backup_format.py` | 412 | `user_config_backup_format.py` | 321 |
| `history_backup_validation.py` | 248 | `user_config_backup_validation.py` | 406 |
| `history_backup_plan.py` | 633 | `user_config_backup_components.py` | 573 |
| `history_backup_import_types.py` / `history_restore_metadata.py` | — | `user_config_restore_types.py` | — |
| | ~4900 | | ~3500 |

Same job/session/chunked-upload pattern implemented twice with divergent details (see duplication-ledger D2).

### 5e. Settings & misc
`settings_store.py` (308; `ApiSettings = ProviderSettings` alias at line 308), `provider_settings.py` (636; same alias again at line 629), `color_settings.py`, `network_egress.py` (414), `provider_validation.py`, `provider_model_discovery.py`, `prompt_templates.py` (686), `prompt_snippets.py`, `security.py` (295), `auth_routing.py` (352 — auth-source/mode normalization duplicated in `executor_transport.py`), `startup_auth.py`, `instance_lock.py`, `lan_access.py`, `app_version.py`.

## 6. Frontend (`frontend/src`, 173 TS files, 45.3k lines)

- **Entry**: `main.ts` → `legacy-app.js` shim → `bootstrap.ts:initializeLegacyBridge`. A second bundle `history.ts` for `/history` page; a worker bundle for the image editor.
- **State**: `state.ts` — a single `WebUIState` interface with `[key: string]: any` index signature (state.ts:5-6) holding ~40 loosely-typed fields; **83 of 173 files import it**. Mutation is direct assignment scattered across modules (e.g. `tasks.ts:76,157-164`). No store, no events, no invariants.
- **Bridge**: `legacy-bridge.ts` declares `WebUIBridge` with ~60 methods hung on `window.__codexImageWebUI`; `bootstrap.ts` wires modules into it. The "legacy" name survives from a migration that is now complete — the bridge **is** the architecture.
- **Hub dependencies**: `i18n.ts` ← 87 importers (12 locale files × ~1400 keys each, manually mirrored), `state.ts` ← 83, `types.ts` ← 18.
- **Import cycles** (3): `legacy-bridge ↔ state`, `model-selection ↔ provider-selection`, `model-parameter-drafts → provider-selection → model-selection`.
- Largest files: `image-editor.ts` 1156, `api-provider-settings.ts` 1076, `prompt-templates.ts` 992, `task-preview.ts` 969, `history-filters-controller.ts` 942.
- Frontend duplicates server knowledge: `gpt-image-models.ts` hardcodes the same model ID list as `generation/catalog.py:376` despite a `generationCatalog` API existing.

## 7. launcher / packaging / scripts / tests

| Component | Role |
|---|---|
| `launcher/` | Rust tray app: spawns Python WebUI, signed Ed25519 update manifest verification, portable/standard updater handoff. **Fork signature-update system — do not treat as deletable** |
| `packaging/macos`, `packaging/windows` | portable + standard build scripts, per-platform `*_webui_app.py` entry shims |
| `scripts/` | release-contract checker, CSS build, data migration, provider fixture runner |
| `tests/` | 112 entries: unittest-style Python tests incl. contract tests (`test_webui_refactor_contract.py`, `test_codex_provider_contract.py`), plus `tests/frontend/*.test.ts` run by `frontend_runner.py` |
| Root `package.json` | esbuild + tsc; `check:webui` = css + typecheck + bundle |

## 8. Depth summary (Ousterhout)

- **Deep**: generation/*, providers/contracts+registry, auth, http trio, atomic_files, prompt_guard, QueueStorage/SQLiteQueueStorage, SQLiteTaskIndex.
- **Shallow/pass-through**: `client.py` (pure re-export), `webui/atomic_files.py` (re-export, though harmless), `context.py` (field bag), `legacy-app.js`, several `routes/*` files that are thin shells over one service each (acceptable), `task_metadata.py` (mostly re-exports of task_enrichment).
- **Wide-interface modules** (interface ∝ implementation, low leverage): `storage.py` TaskStorage (dozens of public methods), `queue_runtime.py` (1091 lines imported by name with 8 underscore-private symbols into app.py — privacy boundary not respected), `app.py` re-importing `_private` helpers wholesale.
