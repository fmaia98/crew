export type McpScope = { only?: unknown; except?: unknown } | null | undefined;

const names = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n.length > 0) : null);

export const isClaudeAi = (name: string) => /^claude\.ai /i.test(name);

export function scopeProfile(scope: McpScope, ownServer: string | null): { managedSettings?: Record<string, unknown>; env?: Record<string, string> } {
  if (!scope || typeof scope !== "object") return {};
  const only = names(scope.only);
  if (only) {
    const allowed = ownServer && !only.includes(ownServer) ? [...only, ownServer] : only;
    return {
      managedSettings: { allowedMcpServers: allowed.map((serverName) => ({ serverName })) },
      ...(only.some(isClaudeAi) ? {} : { env: { ENABLE_CLAUDEAI_MCP_SERVERS: "false" } }),
    };
  }
  const except = (names(scope.except) ?? []).filter((n) => n !== ownServer);
  if (!except.length) return {};
  return { managedSettings: { deniedMcpServers: except.map((serverName) => ({ serverName })) } };
}
