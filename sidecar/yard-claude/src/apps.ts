import { MAX_WIDGET_HTML, toolName, uiResource, visibility, type WidgetResource, widgetResource, widgetResult } from "./mcp";

interface ToolInfo {
  server: string;
  tool: string;
  uri: string | null;
  readOnly: boolean;
  visibility: string[];
}

export interface WidgetPayload extends WidgetResource {
  server: string;
  tool: string;
  uri: string;
  input: unknown;
  result: unknown;
}

const READ_TIMEOUT_MS = 8000;
const REFRESH_EVERY_MS = 3000;

function timeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

export function createApps(q: {
  mcpServerStatus(): Promise<any[]>;
  readMcpResource(server: string, uri: string): Promise<any>;
  request?: (r: object) => Promise<any>;
}) {
  let tools = new Map<string, ToolInfo>();
  let refreshedAt = 0;
  const resources = new Map<string, Promise<WidgetResource | null>>();
  const calls = new Map<string, { name: string; input: unknown }>();

  async function refresh() {
    refreshedAt = Date.now();
    const next = new Map<string, ToolInfo>();
    for (const s of await q.mcpServerStatus()) {
      if (typeof s?.name !== "string" || !Array.isArray(s.tools)) continue;
      for (const t of s.tools) {
        if (typeof t?.name !== "string") continue;
        next.set(toolName(s.name, t.name), {
          server: s.name,
          tool: t.name,
          uri: uiResource(t._meta),
          readOnly: t.annotations?.readOnly === true || t.annotations?.readOnlyHint === true,
          visibility: visibility(t._meta),
        });
      }
    }
    tools = next;
  }

  async function lookup(name: string): Promise<ToolInfo | null> {
    if (!tools.has(name) && Date.now() - refreshedAt > REFRESH_EVERY_MS) await refresh().catch(() => {});
    return tools.get(name) ?? null;
  }

  function read(server: string, uri: string): Promise<WidgetResource | null> {
    const key = `${server}\n${uri}`;
    let p = resources.get(key);
    if (!p) {
      p = q.readMcpResource(server, uri).then(
        (r) => widgetResource(r?.contents),
        () => null,
      );
      p.then((r) => {
        if (!r) resources.delete(key);
      });
      resources.set(key, p);
    }
    return p;
  }

  return {
    started(block: { id: string; name: string; input: unknown }) {
      if (typeof block?.name === "string" && block.name.startsWith("mcp__")) calls.set(block.id, { name: block.name, input: block.input ?? {} });
    },

    async completed(block: any, toolUseResult: unknown): Promise<WidgetPayload | null> {
      const call = calls.get(block?.tool_use_id);
      calls.delete(block?.tool_use_id);
      if (!call || block?.is_error) return null;
      const info = await lookup(call.name);
      if (!info?.uri) return null;
      const res = await timeout(read(info.server, info.uri), READ_TIMEOUT_MS);
      if (!res || res.html.length > MAX_WIDGET_HTML) return null;
      return { ...res, server: info.server, tool: info.tool, uri: info.uri, input: call.input, result: widgetResult(block, toolUseResult) };
    },

    async call(server: string, tool: string, args: unknown): Promise<unknown> {
      const name = toolName(server, tool);
      const info = await lookup(name);
      if (!info || info.server !== server) throw new Error(`${server} has no tool ${tool}`);
      if (!info.visibility.includes("app")) throw new Error(`${tool} is not offered to widgets`);
      if (!q.request) throw new Error("this Claude Code cannot run a widget's tool calls");
      const r = await q.request({
        subtype: "mcp_call",
        tool: name,
        arguments: args && typeof args === "object" ? args : {},
        result_not_for_model: true,
        check_permissions: !info.readOnly,
      });
      return r?.response ?? r;
    },
  };
}
