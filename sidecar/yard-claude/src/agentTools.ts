/** Crew's own tools (see yardd's agent_tools.rs): an agent's
 * conversation gets them all. Other sessions get connector and board tools.
 * yardd's `start` carries `tools`: the stdio MCP server to launch (`yardd
 * agent-tools` with a key that names this one conversation). Never given to
 * a restricted session. */
export const SERVER = "crew";

export type Start = { restricted?: boolean; tools?: Record<string, unknown> | null; browser?: Record<string, unknown> | null };

/** The host's browser (yardd's browser.rs): a server of its own, so its tools
 * go through the session's permission mode, unlike Crew's. */
export const BROWSER = "crew-browser";

/** SDK options that add the server and let its tools run unasked: they act
 * only on the agent's own conversation, and yardd caps them. */
export function agentToolsProfile(start: Start): Record<string, unknown> {
  if (start.restricted) return {};
  const given = (v: unknown) => !!v && typeof v === "object";
  const mcpServers = { ...(given(start.tools) ? { [SERVER]: start.tools } : {}), ...(given(start.browser) ? { [BROWSER]: start.browser } : {}) };
  if (!Object.keys(mcpServers).length) return {};
  return { mcpServers, ...(given(start.tools) ? { allowedTools: [`mcp__${SERVER}`] } : {}) };
}

export const isOwnTool = (name: string) => name.startsWith(`mcp__${SERVER}__`);

/** How a call reads in the thread, as yardd labels it for the other engines. */
export function ownToolLabel(name: string, input: any): { title: string; detail: string; kind?: "board"; input?: unknown } | null {
  if (!isOwnTool(name)) return null;
  const s = (v: unknown) => (typeof v === "string" ? v.split(/\s+/).filter(Boolean).join(" ") : "");
  switch (name.slice(`mcp__${SERVER}__`.length)) {
    case "notify_owner":
      return { title: "Asked for you", detail: s(input?.message) };
    case "message_agent":
      return { title: `Messaged @${s(input?.to).replace(/^@/, "")}`, detail: s(input?.text) };
    case "list_agents":
      return { title: "Listed agents", detail: "" };
    case "remember":
      return { title: "Remembered", detail: s(input?.text) };
    case "set_memory":
      return { title: "Updated memory", detail: s(input?.text) };
    case "update_setup":
      return { title: "Updated its setup", detail: Object.keys(input ?? {}).join(", ") };
    case "slack_reply":
      return { title: "Posted in Slack", detail: s(input?.text) };
    case "request_connector":
      return { title: `Asked to connect ${s(input?.service)}`, detail: s(input?.reason) };
    case "board_create": {
      const title = s(input?.title) || "a board";
      const count = Array.isArray(input?.nodes) ? input.nodes.length : 0;
      return { kind: "board", title: "Drew", detail: `${title} · ${count} ${count === 1 ? "node" : "nodes"}`, input };
    }
    case "board_update": {
      const counts = [
        ["nodes", "node edit"], ["edges", "edge edit"], ["groups", "group edit"],
        ["removeNodes", "node removal"], ["removeEdges", "edge removal"], ["removeGroups", "group removal"],
      ].flatMap(([key, label]) => {
        const entries = input?.patch?.[key];
        return Array.isArray(entries) && entries.length
          ? [`${entries.length} ${label}${entries.length === 1 ? "" : "s"}`] : [];
      });
      return { kind: "board", title: "Updated the board", detail: counts.join(", "), input };
    }
    case "board_read":
      return { title: "Read architecture board", detail: "" };
    default:
      return null;
  }
}
