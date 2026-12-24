import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { type ClaudeReset, fromResetStatus } from "./usage";

const API = process.env.YARD_CLAUDE_API ?? "https://api.anthropic.com";

const configDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function accessToken(): string | null {
  if (process.platform === "darwin") {
    const dir = process.env.CLAUDE_CONFIG_DIR;
    const suffix = dir ? `-${createHash("sha256").update(dir.normalize("NFC")).digest("hex").slice(0, 8)}` : "";
    let user = process.env.USER;
    try {
      user ||= userInfo().username;
    } catch {}
    const r = Bun.spawnSync(["security", "find-generic-password", "-a", user || "", "-s", `Claude Code-credentials${suffix}`, "-w"], { stderr: "ignore" });
    if (r.exitCode === 0) {
      try {
        const token = JSON.parse(r.stdout.toString())?.claudeAiOauth?.accessToken;
        if (typeof token === "string" && token) return token;
      } catch {}
    }
  }
  const token = readJson(join(configDir(), ".credentials.json"))?.claudeAiOauth?.accessToken;
  return typeof token === "string" && token ? token : null;
}

function organization(): string | null {
  const file = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, ".claude.json") : join(homedir(), ".claude.json");
  const org = readJson(file)?.oauthAccount?.organizationUuid;
  return typeof org === "string" && /^[A-Za-z0-9-]+$/.test(org) ? org : null;
}

function headers(token: string, version: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "anthropic-beta": "oauth-2025-04-20",
    "Content-Type": "application/json",
    "User-Agent": `claude-cli/${version} (external, cli)`,
  };
}

export async function readResets(version: string): Promise<ClaudeReset[] | null> {
  const token = accessToken();
  if (!token) return null;
  const res = await fetch(`${API}/api/oauth/usage?cedar_ember=1&skip_spend=1`, { headers: headers(token, version), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`usage endpoint answered ${res.status}`);
  return fromResetStatus((await res.json())?.cedar_ember);
}

export interface ResetOutcome {
  result: string;
  reason: string | null;
  resetsLeft: number | null;
}

export async function spendReset(grantId: string, version: string): Promise<ResetOutcome> {
  if (!/^[a-z0-9_-]{1,128}$/i.test(grantId)) throw new Error("not a reset id");
  const token = accessToken();
  const org = organization();
  if (!token || !org) throw new Error("this account's Claude login could not be read; sign in again");
  const res = await fetch(`${API}/api/organizations/${org}/reset_rate_limits`, {
    method: "POST",
    headers: headers(token, version),
    body: JSON.stringify({ program: "cedar_ember", grant_id: grantId, request_id: randomUUID() }),
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 401 || res.status === 403) throw new Error("Claude refused this login; sign in again");
  if (res.status === 429) throw new Error("Claude is rate limiting resets; try again in a minute");
  if (!res.ok) throw new Error(`Claude answered ${res.status}`);
  const body: any = await res.json().catch(() => null);
  const result = typeof body?.result === "string" ? body.result : "unavailable";
  return {
    result,
    reason: typeof body?.reason === "string" ? body.reason : null,
    resetsLeft: Number.isInteger(body?.resets_left) ? body.resets_left : null,
  };
}
