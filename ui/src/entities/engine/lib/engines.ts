import type { Engine, ModelInfo, Models } from "@/shared/api";

export const ENGINES: Engine[] = ["claude", "codex", "opencode", "grok", "gemini", "antigravity"];

export const ENGINE_NAME: Record<Engine, string> = {
  claude: "Claude",
  codex: "Codex",
  opencode: "OpenCode",
  grok: "Grok",
  gemini: "Gemini",
  antigravity: "Antigravity",
};

export const ENGINE_LABEL: Record<Engine, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  grok: "Grok",
  gemini: "Gemini",
  antigravity: "Antigravity",
};

export const ENGINE_INSTALL: Record<Engine, string> = {
  claude: "npm i -g @anthropic-ai/claude-code",
  codex: "npm i -g @openai/codex",
  opencode: "npm i -g opencode-ai",
  grok: "npm i -g @xai-official/grok",
  gemini: "npm i -g @google/gemini-cli",
  antigravity: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
};

export const ENGINE_LOGIN: Record<Engine, string> = {
  claude: "claude setup-token",
  codex: "codex login --device-auth",
  opencode: "opencode auth login",
  grok: "grok login --device-auth",
  gemini: "gemini",
  antigravity: "agy login",
};

export const ENGINE_ACCOUNT: Partial<Record<Engine, string>> = {
  codex: "ChatGPT",
  grok: "Grok (x.ai)",
  claude: "Claude",
  gemini: "Google",
  antigravity: "Google",
};

export const addsProviders = (engine: Engine) => engine === "opencode";

export const canSteer = (_engine: Engine) => true;

export const queuedHint = (engine: Engine) => (engine === "gemini" ? "sent when the current turn ends" : "the mate reads it after its current step");

const ALWAYS: Engine[] = ["claude", "codex"];

export function pickerEngines(models: Models, first?: Engine): Engine[] {
  const listed = ENGINES.filter((e) => ALWAYS.includes(e) || (models[e]?.length ?? 0) > 0);
  return first ? [first, ...listed.filter((e) => e !== first)] : listed;
}

export function modelsForAccount(list: ModelInfo[], account: string | undefined, current?: string): ModelInfo[] {
  if (!account) return list;
  return list.filter((m) => !m.accounts || m.accounts.includes(account) || m.id === current);
}

export function reviewEngine(engine: Engine, models: Models): Engine | null {
  const preferred: Engine = engine === "claude" ? "codex" : "claude";
  if (preferred !== engine && (models[preferred]?.length ?? 0) > 0) return preferred;
  return ENGINES.find((e) => e !== engine && (models[e]?.length ?? 0) > 0) ?? null;
}

export function shownEffort(models: Models, engine: Engine, model: string, effort: string): string {
  const efforts = models[engine]?.find((m) => m.id === model)?.efforts ?? [];
  return efforts.length > 0 ? effort : "";
}

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  "github-copilot": "GitHub Copilot",
  google: "Google",
  openai: "OpenAI",
  opencode: "OpenCode",
  "opencode-go": "OpenCode Go",
  openrouter: "OpenRouter",
  xai: "xAI",
};

const titleWords = (id: string) =>
  id
    .split("-")
    .filter(Boolean)
    .map((word) => {
      const known: Record<string, string> = {
        ai: "AI",
        gpt: "GPT",
        claude: "Claude",
        codex: "Codex",
        deepseek: "DeepSeek",
        gemini: "Gemini",
        grok: "Grok",
        kimi: "Kimi",
        llama: "Llama",
        mistral: "Mistral",
        oss: "OSS",
        qwen: "Qwen",
      };
      if (/^\d+(?:\.\d+)*[a-z]$/i.test(word)) return word.toUpperCase();
      return known[word.toLowerCase()] ?? (word ? word[0].toUpperCase() + word.slice(1) : word);
    })
    .join(" ");

export const modelProvider = (model: Pick<ModelInfo, "id">) => (model.id.includes("/") ? model.id.split("/")[0] : "");
export const providerName = (id: string) => PROVIDER_NAMES[id] ?? titleWords(id);

export function modelLabel(model: Pick<ModelInfo, "id" | "name">, withProvider = false): string {
  const provider = modelProvider(model);
  const raw = model.id.split("/").pop() || model.id;
  let name = !model.name || model.name === model.id || (provider && model.name.startsWith(`${provider}/`)) ? titleWords(raw) : model.name;
  for (const suffix of [` (${provider})`, ` (${providerName(provider)})`]) {
    if (provider && name.toLowerCase().endsWith(suffix.toLowerCase())) name = name.slice(0, -suffix.length);
  }
  return withProvider && provider ? `${name} (${providerName(provider)})` : name;
}

export function modelGroups(engine: Engine, models: ModelInfo[]): { id: string; name: string; models: ModelInfo[] }[] {
  if (engine !== "opencode") return [{ id: "", name: "", models }];
  const groups = new Map<string, ModelInfo[]>();
  for (const model of models) {
    const provider = modelProvider(model);
    groups.set(provider, [...(groups.get(provider) ?? []), model]);
  }
  return [...groups].map(([id, grouped]) => ({ id, name: providerName(id), models: grouped }));
}
