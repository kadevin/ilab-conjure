// Import-cycle guard for the webui frontend (B1.5 regression check).
// Scans codex_image/webui/frontend/src/*.ts, resolves relative imports, and
// fails on value-level import cycles. Type-only edges are erased before cycle
// detection: a cycle that exists only through `import type` is erased at
// compile time and cannot break initialization order.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "codex_image", "webui", "frontend", "src");

const IMPORT_RE = /import[\s]+(?:type[\s]+)?(?:[^'"]*?from[\s]+)?["'](\.[^'"]+)["']/g;

function edgesOf(file, text) {
  const edges = [];
  for (const match of text.matchAll(IMPORT_RE)) {
    const typeOnly = /^import[\s]+type[\s]/.test(match[0]);
    edges.push({ target: `${match[1].slice(2)}.ts`, typeOnly });
  }
  return edges;
}

const files = readdirSync(SRC).filter((name) => name.endsWith(".ts"));
const present = new Set(files);
const graph = new Map();
for (const file of files) {
  const text = readFileSync(join(SRC, file), "utf8");
  graph.set(file, edgesOf(file, text).filter((edge) => present.has(edge.target)));
}

function sccs(valueEdgesOnly) {
  let index = 0;
  const indices = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const result = [];
  function strongconnect(v) {
    indices.set(v, index);
    low.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const edge of graph.get(v) || []) {
      if (valueEdgesOnly && edge.typeOnly) continue;
      const w = edge.target;
      if (!indices.has(w)) {
        strongconnect(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), indices.get(w)));
      }
    }
    if (low.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      const selfLoop = scc.length === 1
        && (graph.get(scc[0]) || []).some((edge) => edge.target === scc[0] && (!valueEdgesOnly || !edge.typeOnly));
      if (scc.length > 1 || selfLoop) result.push(scc);
    }
  }
  for (const file of files) if (!indices.has(file)) strongconnect(file);
  return result;
}

const valueCycles = sccs(true);
if (valueCycles.length) {
  console.error("webui frontend value-level import cycles detected:");
  for (const scc of valueCycles) console.error(`  ${scc.join(" -> ")}`);
  process.exit(1);
}
console.log(`webui import-cycle check: ${files.length} files, no value-level cycles`);
