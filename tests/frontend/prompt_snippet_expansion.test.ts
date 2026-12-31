import assert from "node:assert/strict";
import test from "node:test";

test("prompt snippets preserve boundaries during expansion and restoration", async () => {
  const bridge: any = {
    state: {
      promptSnippets: [
        { id: "makeup", tag: "妆容", title: "妆容", content: "妆容完整内容", category: "常用", order: 0 },
        { id: "skin", tag: "肤质", title: "肤质", content: "肤质完整内容", category: "常用", order: 1 },
        { id: "light", tag: "光线", title: "光线", content: "自然光", category: "常用", order: 2 },
        { id: "side-light", tag: "光线：侧光", title: "光线：侧光", content: "柔和的侧光", category: "常用", order: 3 },
        { id: "soft", tag: "soft(warm)", title: "soft(warm)", content: "soft warm light", category: "常用", order: 4 },
      ],
    },
    els: {},
    methods: {},
  };
  const previousWindow = (globalThis as any).window;
  (globalThis as any).window = { __codexImageWebUI: bridge };

  try {
    const { initPromptSnippetsFeature } = await import(
      "../../codex_image/webui/frontend/src/prompt-snippets"
    );
    initPromptSnippetsFeature();

    assert.equal(
      bridge.methods.expandPromptSnippets("主体描述。~妆容~肤质"),
      "主体描述。妆容完整内容肤质完整内容",
    );
    assert.equal(
      bridge.methods.expandPromptSnippets("普通正文中的波浪号~妆容"),
      "普通正文中的波浪号~妆容",
      "a tilde embedded in ordinary text must not become a snippet reference",
    );
    assert.equal(
      bridge.methods.expandPromptSnippets("人像。~光线：侧光 ~Soft(warm)"),
      "人像。柔和的侧光 soft warm light",
      "a saved tag may contain punctuation",
    );
    assert.equal(bridge.methods.expandPromptSnippets("~光线：正面"), "自然光：正面");
    const restored = bridge.methods.findPromptSnippetRefAt("人像。~光线：侧光 ", 3);
    assert.deepEqual([restored?.snippet.id, restored?.end], ["side-light", 9]);

    for (const [tag, spelling] of [["İstanbul", "i\u0307stanbul"], ["i\u0307stanbul", "İstanbul"]]) {
      bridge.state.promptSnippets = [{ id: "city", tag, content: "城市全景" }];
      assert.equal(
        bridge.methods.expandPromptSnippets(`~${tag} ~${spelling}，~${tag}~${spelling}！~${tag}x`),
        `城市全景 城市全景，城市全景城市全景！~${tag}x`,
      );
      const city = bridge.methods.findPromptSnippetRefAt(`~${spelling}，夜景`, 0);
      assert.deepEqual([city?.snippet.id, city?.end], ["city", 1 + spelling.length]);
    }
  } finally {
    (globalThis as any).window = previousWindow;
  }
});
