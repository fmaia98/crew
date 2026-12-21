// The engines Crew drives, in one place (yardd's twin is crates/yardd/src/engines.rs).
import type { Engine, ModelInfo, Models } from "./protocol";

/** Every engine, in the order pickers and the Hosts page list them. */
export const ENGINES: Engine[] = ["claude", "codex", "opencode", "grok", "gemini", "antigravity"];

/** Short names: "Hand off to Codex". */
export const ENGINE_NAME: Record<Engine, string> = { claude: "Claude", codex: "Codex", opencode: "OpenCode", grok: "Grok", gemini: "Gemini", antigravity: "Antigravity" };

/** Product names, for logins and the Hosts page. */
export const ENGINE_LABEL: Record<Engine, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", grok: "Grok", gemini: "Gemini", antigravity: "Antigravity" };

/** How to install each CLI on a host. */
export const ENGINE_INSTALL: Record<Engine, string> = {
  claude: "npm i -g @anthropic-ai/claude-code",
  codex: "npm i -g @openai/codex",
  opencode: "npm i -g opencode-ai",
  grok: "npm i -g @xai-official/grok",
  gemini: "npm i -g @google/gemini-cli",
  // Google's installer, as t3code offers it; it puts `agy` in ~/.local/bin.
  antigravity: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
};

/** How to log each CLI in from a terminal, for a host the app cannot reach yet. */
export const ENGINE_LOGIN: Record<Engine, string> = {
  claude: "claude setup-token",
  codex: "codex login --device-auth",
  opencode: "opencode auth login",
  grok: "grok login --device-auth",
  gemini: "gemini",
  antigravity: "agy login",
};

/** Where a device-code login signs in, for "sign in with your … account". */
export const ENGINE_ACCOUNT: Partial<Record<Engine, string>> = { codex: "ChatGPT", grok: "Grok (x.ai)", claude: "Claude", gemini: "Google", antigravity: "Google" };

/** OpenCode runs on providers, each logged in on its own: its Log in adds one. */
export const addsProviders = (engine: Engine) => engine === "opencode";

/** Whether a message sent mid-turn can steer the running turn
 *  (yardd's `engines::can_steer`). Every engine supports steering: Claude,
 *  Codex, OpenCode (`_session/steering`), Antigravity (mid-turn
 *  `session/prompt`), Grok (`_x.ai/interject`), and ACP engines without
 *  native steering by interrupting and starting the chosen message on Steer. */
export const canSteer = (_engine: Engine) => true;

/** When a queued message reaches the agent, as the queue and the send button say it.
 *  Gemini's ACP server aborts on a second prompt, so queued messages wait for the
 *  turn to end unless the user clicks Steer. */
export const queuedHint = (engine: Engine) =>
  engine === "gemini" ? "sent when the current turn ends" : "the mate reads it after its current step";

/** Claude and Codex are always offered, as before there were more; any other
 *  engine only once its host reports models for it (it is installed there). */
const ALWAYS: Engine[] = ["claude", "codex"];

/** The engines a model picker lists on a host, `first` leading. */
export function pickerEngines(models: Models, first?: Engine): Engine[] {
  const listed = ENGINES.filter((e) => ALWAYS.includes(e) || (models[e]?.length ?? 0) > 0);
  return first ? [first, ...listed.filter((e) => e !== first)] : listed;
}

/** The models an account may pick: one only some accounts' plans have names
 *  them (`accounts`). The model in use stays, so the picker still shows it. */
export function modelsForAccount(list: ModelInfo[], account: string | undefined, current?: string): ModelInfo[] {
  if (!account) return list;
  return list.filter((m) => !m.accounts || m.accounts.includes(account) || m.id === current);
}

/** Which engine reviews work done on `engine`: Claude and Codex review each
 *  other, any other engine gets Claude, else the first one with models. */
export function reviewEngine(engine: Engine, models: Models): Engine | null {
  const preferred: Engine = engine === "claude" ? "codex" : "claude";
  if (preferred !== engine && (models[preferred]?.length ?? 0) > 0) return preferred;
  return ENGINES.find((e) => e !== engine && (models[e]?.length ?? 0) > 0) ?? null;
}

/** The effort a session shows: none when its model takes no effort (some
 *  OpenCode, Grok, Gemini and Antigravity ones), whatever the choice still carries from
 *  the model picked before. Matches EffortPicker, which then has no chip. */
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

const titleWords = (id: string) => id.split("-").filter(Boolean).map((word) => {
  const known: Record<string, string> = { ai: "AI", gpt: "GPT", claude: "Claude", codex: "Codex", deepseek: "DeepSeek", gemini: "Gemini", grok: "Grok", kimi: "Kimi", llama: "Llama", mistral: "Mistral", oss: "OSS", qwen: "Qwen" };
  if (/^\d+(?:\.\d+)*[a-z]$/i.test(word)) return word.toUpperCase();
  return known[word.toLowerCase()] ?? (word ? word[0].toUpperCase() + word.slice(1) : word);
}).join(" ");

export const modelProvider = (model: Pick<ModelInfo, "id">) => model.id.includes("/") ? model.id.split("/")[0] : "";
export const providerName = (id: string) => PROVIDER_NAMES[id] ?? titleWords(id);

/** A name for people, even when an older host sent only `provider/model-id`. */
export function modelLabel(model: Pick<ModelInfo, "id" | "name">, withProvider = false): string {
  const provider = modelProvider(model);
  const raw = model.id.split("/").pop() || model.id;
  let name = !model.name || model.name === model.id || (provider && model.name.startsWith(`${provider}/`)) ? titleWords(raw) : model.name;
  for (const suffix of [` (${provider})`, ` (${providerName(provider)})`]) {
    if (provider && name.toLowerCase().endsWith(suffix.toLowerCase())) name = name.slice(0, -suffix.length);
  }
  return withProvider && provider ? `${name} (${providerName(provider)})` : name;
}

/** OpenCode's long flat catalog becomes provider sections; other engines stay flat. */
export function modelGroups(engine: Engine, models: ModelInfo[]): { id: string; name: string; models: ModelInfo[] }[] {
  if (engine !== "opencode") return [{ id: "", name: "", models }];
  const groups = new Map<string, ModelInfo[]>();
  for (const model of models) {
    const provider = modelProvider(model);
    groups.set(provider, [...(groups.get(provider) ?? []), model]);
  }
  return [...groups].map(([id, grouped]) => ({ id, name: providerName(id), models: grouped }));
}
