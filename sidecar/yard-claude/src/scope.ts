export type McpScope = { only?: unknown; except?: unknown; origins?: unknown } | null | undefined;

type PolicyEntry = { serverName: string } | { serverUrl: string };

const names = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n.length > 0) : null);

export const isClaudeAi = (name: string) => /^claude\.ai /i.test(name);

export const isPolicyName = (name: string) => /^[A-Za-z0-9_-]+$/.test(name);

function originsOf(v: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [name, origin] of Object.entries(v as Record<string, unknown>)) {
    if (typeof origin !== "string") continue;
    try {
      const u = new URL(origin);
      if (u.protocol === "https:" || u.protocol === "http:") out.set(name, `${u.protocol}//${u.host}`);
    } catch {}
  }
  return out;
}

function entries(list: string[], origins: Map<string, string>): PolicyEntry[] {
  const out: PolicyEntry[] = [];
  const urls = new Set<string>();
  for (const name of list) {
    if (isPolicyName(name)) {
      out.push({ serverName: name });
      continue;
    }
    const origin = origins.get(name);
    if (!origin) continue;
    const serverUrl = `${origin}/*`;
    if (urls.has(serverUrl)) continue;
    urls.add(serverUrl);
    out.push({ serverUrl });
  }
  return out;
}

export function scopeProfile(scope: McpScope, ownServer: string | null): { managedSettings?: Record<string, unknown>; env?: Record<string, string> } {
  if (!scope || typeof scope !== "object") return {};
  const origins = originsOf(scope.origins);
  const only = names(scope.only);
  if (only) {
    const allowed = ownServer && !only.includes(ownServer) ? [...only, ownServer] : only;
    return {
      managedSettings: { allowedMcpServers: entries(allowed, origins) },
      ...(only.some(isClaudeAi) ? {} : { env: { ENABLE_CLAUDEAI_MCP_SERVERS: "false" } }),
    };
  }
  const except = (names(scope.except) ?? []).filter((n) => n !== ownServer);
  const denied = entries(except, origins);
  if (!denied.length) return {};
  return { managedSettings: { deniedMcpServers: denied } };
}
