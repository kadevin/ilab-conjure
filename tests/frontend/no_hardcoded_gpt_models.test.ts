import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cwd } from "node:process";

import { catalogGptImageModels, isGptImageModel } from "../../codex_image/webui/frontend/src/gpt-image-family";

// Regression guard for B1.4: GPT Image model knowledge is derived from the
// generation catalog (the `gpt-image` family), never from a hardcoded release
// list. No frontend source may pin a specific GPT Image 2.x release id.
// The runner executes node with cwd at the repository root.
// The deleted gpt-image-models.ts list pinned exact releases; the regression
// being guarded is the exact `gpt-image-2.5` release literal (backlog B1.4).
// `startsWith("gpt-image-2.6-")` capability gates are a separate concern.
const PINNED_RELEASE = /gpt-image-2\.5/;

test("frontend sources pin no GPT Image release outside type definitions", () => {
  const offenders: string[] = [];
  const directory = join(cwd(), "codex_image", "webui", "frontend", "src");
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".ts")) continue;
    const text = readFileSync(join(directory, file), "utf8");
    const code = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    if (PINNED_RELEASE.test(code)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `hardcoded GPT release ids in: ${offenders.join(", ")}`);
});

test("gpt-image-family classifies catalog members and versioned fallbacks", () => {
  const catalog = {
    models: [
      { id: "gpt-image-2", family_id: "gpt-image" },
      { id: "gpt-image-2.7-flare", family_id: "gpt-image" },
      { id: "nano-banana-pro", family_id: "gemini-image" },
    ],
  } as never;

  assert.equal(isGptImageModel(catalog, "gpt-image-2"), true);
  assert.equal(isGptImageModel(catalog, "gpt-image-2.7-flare"), true, "catalog-derived, not list-derived");
  assert.equal(isGptImageModel(catalog, "gpt-image-2.5-flare"), false, "absent release is not GPT Image once catalog is loaded");
  assert.equal(isGptImageModel(catalog, "nano-banana-pro"), false);
  assert.equal(catalogGptImageModels(catalog).length, 2);

  assert.equal(isGptImageModel(null, "gpt-image-2"), true);
  assert.equal(isGptImageModel(null, "gpt-image-2.6-sunburst"), true);
  assert.equal(isGptImageModel(null, "nano-banana-pro"), false);
  assert.equal(isGptImageModel(null, "gpt-image-3"), false);
  assert.equal(isGptImageModel(null, ""), false);
});
