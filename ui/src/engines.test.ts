import { describe, expect, test } from "bun:test";
import { canSteer, ENGINES, ENGINE_INSTALL, ENGINE_LABEL, ENGINE_LOGIN, ENGINE_NAME, modelGroups, modelLabel, modelsForAccount, pickerEngines, providerName, queuedHint, reviewEngine, shownEffort } from "./engines";
import type { ModelInfo, Models } from "./protocol";

const m = (id: string): ModelInfo => ({ id, name: id, efforts: [] });

describe("engines", () => {
  test("every engine has a name, a label, an install and a login hint", () => {
    for (const e of ENGINES) {
      expect(ENGINE_NAME[e]).toBeTruthy();
      expect(ENGINE_LABEL[e]).toBeTruthy();
      expect(ENGINE_INSTALL[e]).toBeTruthy();
      expect(ENGINE_LOGIN[e]).toBeTruthy();
    }
  });

  test("every engine supports steering; queued hints reflect mid-turn vs end-of-turn delivery", () => {
    for (const e of ENGINES) {
      expect(canSteer(e)).toBe(true);
    }
    expect(queuedHint("claude")).toBe("the mate reads it after its current step");
    expect(queuedHint("codex")).toBe("the mate reads it after its current step");
    expect(queuedHint("opencode")).toBe("the mate reads it after its current step");
    expect(queuedHint("grok")).toBe("the mate reads it after its current step");
    expect(queuedHint("antigravity")).toBe("the mate reads it after its current step");
    expect(queuedHint("gemini")).toBe("sent when the current turn ends");
  });

  test("Claude and Codex are always offered, the session's engine first", () => {
    const none: Models = {};
    expect(pickerEngines(none)).toEqual(["claude", "codex"]);
    expect(pickerEngines(none, "codex")).toEqual(["codex", "claude"]);
  });

  test("OpenCode and Grok are offered only where their host lists models for them", () => {
    expect(pickerEngines({ grok: [m("g")] })).toEqual(["claude", "codex", "grok"]);
    expect(pickerEngines({ opencode: [m("o")], grok: [] }, "opencode")).toEqual(["opencode", "claude", "codex"]);
  });

  test("work on OpenCode or Grok is reviewed by Claude, else whoever has models", () => {
    expect(reviewEngine("opencode", { claude: [m("c")], grok: [m("g")] })).toBe("claude");
    expect(reviewEngine("grok", { opencode: [m("o")] })).toBe("opencode");
  });

  test("Claude and Codex review each other", () => {
    const both: Models = { claude: [m("c")], codex: [m("x")] };
    expect(reviewEngine("claude", both)).toBe("codex");
    expect(reviewEngine("codex", both)).toBe("claude");
    // No Codex models on the host: nobody else to ask.
    expect(reviewEngine("claude", { claude: [m("c")] })).toBeNull();
  });
});


test("Gemini and Antigravity are offered on hosts that have them and support steering", () => {
  expect(ENGINES).toContain("gemini");
  expect(ENGINES.at(-1)).toBe("antigravity");
  expect(pickerEngines({ antigravity: [m("gemini-4-neon")] })).toEqual(["claude", "codex", "antigravity"]);
  expect(canSteer("antigravity")).toBe(true);
  expect(queuedHint("antigravity")).toBe("the mate reads it after its current step");
  expect(reviewEngine("antigravity", { claude: [m("c")] })).toBe("claude");
  expect(pickerEngines({ gemini: [m("auto")] })).toEqual(["claude", "codex", "gemini"]);
  expect(canSteer("gemini")).toBe(true);
  expect(queuedHint("gemini")).toBe("sent when the current turn ends");
  expect(reviewEngine("gemini", { claude: [m("c")] })).toBe("claude");
});

describe("OpenCode model labels", () => {
  test("raw provider/model ids become readable names", () => {
    expect(modelLabel(m("opencode/gpt-5.6-terra"))).toBe("GPT 5.6 Terra");
    expect(modelLabel(m("opencode/grok-build-0.1"))).toBe("Grok Build 0.1");
    expect(modelLabel(m("opencode-go/kimi-k3.1-pro"), true)).toBe("Kimi K3.1 Pro (OpenCode Go)");
    expect(modelLabel(m("cloudflare-ai-gateway/anthropic/claude-fable-5.2"))).toBe("Claude Fable 5.2");
    expect(modelLabel(m("cloudflare-workers-ai/@cf/openai/gpt-oss-120b"))).toBe("GPT OSS 120B");
  });

  test("names from a current host stay, without a repeated provider in a group", () => {
    expect(modelLabel({ id: "fakeprov/fake-pro", name: "Fake Pro (fakeprov)" })).toBe("Fake Pro");
    expect(modelLabel({ id: "openai/gpt-preview", name: "GPT Preview (OpenAI)" }, true)).toBe("GPT Preview (OpenAI)");
    expect(modelLabel({ id: "anthropic/claude-x", name: "Claude X (Beta)" })).toBe("Claude X (Beta)");
    expect(providerName("github-copilot")).toBe("GitHub Copilot");
    expect(providerName("cloudflare-ai-gateway")).toBe("Cloudflare AI Gateway");
  });

  test("the catalog groups by provider without changing model order", () => {
    const models = [m("opencode/gpt-5.5"), m("openai/gpt-5.5"), m("opencode/grok-4.7")];
    expect(modelGroups("opencode", models).map((g) => [g.name, g.models.length])).toEqual([["OpenCode", 2], ["OpenAI", 1]]);
    expect(modelGroups("codex", models)[0].models).toEqual(models);
  });
});

describe("shownEffort", () => {
  const models: Models = {
    claude: [{ id: "opus", name: "Opus", efforts: ["low", "high"] }],
    opencode: [m("opencode/free")],
  };
  test("a model without efforts shows none, whatever the choice still carries", () => {
    expect(shownEffort(models, "opencode", "opencode/free", "high")).toBe("");
    expect(shownEffort(models, "opencode", "unknown", "high")).toBe("");
  });
  test("a model with efforts shows the chosen one", () => {
    expect(shownEffort(models, "claude", "opus", "high")).toBe("high");
  });
});

test("an account is offered only the models its plan has; the one in use stays", () => {
  const list = [
    { id: "claude-opus-5-5", name: "Opus 5.5", efforts: [] },
    { id: "claude-fable-5-2", name: "Fable 5.2", efforts: [], accounts: ["default"] },
  ];
  expect(modelsForAccount(list, "default").map((m) => m.id)).toEqual(["claude-opus-5-5", "claude-fable-5-2"]);
  expect(modelsForAccount(list, "work").map((m) => m.id)).toEqual(["claude-opus-5-5"]);
  expect(modelsForAccount(list, "work", "claude-fable-5-2").map((m) => m.id)).toEqual(["claude-opus-5-5", "claude-fable-5-2"]);
  expect(modelsForAccount(list, undefined)).toBe(list);
});
