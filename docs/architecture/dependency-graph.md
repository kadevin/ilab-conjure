# Dependency Graph — ilab-conjure

Method: Python AST scan of every `codex_image/**/*.py` (stdlib `ast`, both `import` and relative `from` imports resolved), frontend scanned with regex over `import ... from "./x"` in `frontend/src`. Raw tool output reproduced in the evidence sections.

## 1. Layer-level dependency direction (backend)

Counts = number of cross-group import statements (AST edges).

```
          ┌──────────────────────────────────────────────┐
          │ webui (+ routes)                             │
          │   → core:   48 edges                         │
          │   → providers: 10 edges                      │
          │   → generation: 18 edges                     │
          └───────┬──────────────┬──────────────┬────────┘
                  │              │              │
          ┌───────▼───┐  ┌───────▼────┐  ┌──────▼─────┐
          │ generation│  │ providers  │  │ core root  │
          │  → providers: 7          │  │ (clients,  │
          │  → core: 3   │  → generation: 10 (!)      │  │  auth, http) │
          └────────────┘  │  → core: 19│  └────────────┘
                          └────────────┘        ▲
                                 root → providers: 2 edges
                                 (openai_responses_client imports
                                  codex_responses_client; t8/codex.py
                                  reuse the root clients)
```

**Intended direction** (per generation/ being the canonical pipeline): webui → generation → providers → core.
**Actual**: every layer reaches into every lower layer directly, and `providers` imports `generation` (10 edges) while `generation` imports `providers` (7 edges) — a **cross-layer mutual dependency**, currently acyclic only because the mutual imports land in different modules (`providers/contracts.py` imports `generation/types.py`; `generation/service.py` imports `providers/contracts.py`+`registry.py`).

## 2. Cycles (backend)

AST scan + Tarjan SCC over all 96 backend modules:

```
SCCs with cycles: 0
```

Resolved: the `history_query ↔ task_index` cycle documented in the original survey was broken in B1.3. `TERMINAL_TASK_STATUSES` and the history cursor codec (`encode_history_cursor`/`decode_history_cursor`) moved to the leaf module `codex_image/webui/history_types.py`, which imports nothing from `webui`. `history_query` now depends on `task_index` only under `TYPE_CHECKING`; `tests/test_webui_refactor_contract.py::test_webui_storage_modules_form_an_import_dag` prevents regression.

## 3. Frontend cycles

Regex scan of 173 TS files; 3 cycles:

```
legacy-bridge.ts -> state.ts -> legacy-bridge.ts          (type-only in one direction, benign)
model-selection.ts -> provider-selection.ts -> model-selection.ts
model-parameter-drafts.ts -> provider-selection.ts -> model-selection.ts -> model-parameter-drafts.ts
```

The latter two are value-level cycles in the provider/model selection cluster — the exact area where parameter drafts, model selection, and provider bindings entangle. esbuild tolerates them because access is deferred to runtime, but they defeat tree-shaking and make initialization order fragile.

## 4. Cross-layer access of note

### 4a. webui → providers internals
```
execution_plan_client.py:12-14   providers.contracts / registry / transparency
generation_request.py:13-14      providers.contracts / registry
provider_settings.py:14          providers (ProviderConnection, ProviderModelBinding)
provider_validation.py:9         providers.capabilities
queue_runtime.py:23              providers.registry
routes/generation_catalog.py:13-14  providers.registry / transparency
```
Acceptable direction (webui is the composition root), but note webui **also** imports the root clients directly — bypassing the generation/providers pipeline:

### 4b. webui → root clients (bypass of generation pipeline)
```
app.py:24-31                client.{CodexImageClient, CodexImagesImageClient,
                               OpenAIImagesImageClient, OpenAIResponsesImageClient}
auth_routing.py             client (chooses client class per auth source, lines 258-276)
executor.py:9               client.{CodexImagesImageClient, OpenAIImagesImageClient}
executor_transport.py:15    client + http_connection + httpx_transport
queue_runtime.py            auth + client + http_connection + prompt_guard
task_enrichment.py:8        client.DEFAULT_MAIN_MODEL
task_outputs.py             client.ImageResult
routes/generation.py        client + client_types
```
This is the structural core of duplication item D1: two parallel execution paths — the legacy "choose one of four client classes by auth source" path (`auth_routing` + `executor` + `executor_transport`) and the canonical plan-based path (`generation` + `providers` + `execution_plan_client`). The webui composes **both**.

### 4c. providers → root clients
`providers/codex.py:3-4`, `providers/t8.py:13-16`, `providers/openai.py` — the adapters are thin shims over the four root clients. So the root clients are *not* legacy dead weight; they are the transport implementation for the canonical adapters **and** simultaneously the direct executors of the legacy path. The duplication is in the *dispatching*, not in the clients themselves. Exception: gemini adapter bypasses the client classes entirely and uses `UrllibTransport` directly (`gemini.py:203`), i.e. a third transport composition style.

## 5. Shared mutable state reached through imports

Not import edges, but coupling through module-level/ctx-level mutable singletons:

| Shared object | Owner | Mutated from |
|---|---|---|
| `app.state.*` mirror of `WebUIContext` | `context.py:155-214` | every routes/* module reads/writes via `ctx` |
| `ctx.active_task_ids` (set) | `queue_runtime.execute_task` (`queue_runtime.py:901`) | + cancellation/events readers |
| `ctx.running_worker_tasks` | `queue_runtime.py:947` | cancellation.py, routes/queue.py |
| `ctx.responses_file_unsupported_keys` | `queue_runtime.py:989` | capability probing |
| `window.__codexImageWebUI` + `state` | `bootstrap.ts` | 83/173 frontend files |
| `default_registry()` | re-created per call site (`queue_runtime.py`, `generation_request.py`, `routes/generation_catalog.py`…) | no shared mutation, but repeated construction [推断: cheap, yet inconsistent if adapters ever carry state] |

## 6. Private-interface violations

`app.py` imports 8 underscore-private symbols from `queue_runtime` and ~20 from `auth_routing`/`recovery` (`app.py:61-118`). `storage.py` imports 12 underscore-private helpers from `task_card_projection` (`storage.py:5-17`). Underscore privacy is used as namespacing, not as a boundary — a lint rule (`SLF001`-style) cannot be enabled without a reorganization first.

## 7. Tool output (reproduced)

Backend scan script: walk `codex_image`, `ast.parse`, collect `Import`/`ImportFrom` with relative-level resolution; cycle detection via iterative Tarjan SCC. Frontend: regex `import[^'"]*['"](\.[^'"]+)['"]` over `frontend/src/*.ts`, DFS cycle detection. Full edge JSON: `/tmp/edges.json` on the survey machine [推断: reproducible in ~20 lines, script inline in survey transcript].
