export type Route =
  | { page: "new"; parent?: string }
  | { page: "hosts"; host?: string; tab?: "sessions" | "engines" | "system" }
  | { page: "subscriptions" }
  | { page: "sessions" }
  | { page: "archivedSessions" }
  | { page: "agents" }
  | { page: "agent"; id: string }
  | { page: "agentSessions"; id: string }
  | { page: "agentEdit"; id: string }
  | { page: "settings" }
  | { page: "session"; id: string }
  | { page: "review"; id: string }
  | { page: "automations" }
  | { page: "connectors" }
  | { page: "slack"; team: string; channel: string; thread?: string; focus?: string; work?: string }
  | { page: "approvals" }
  | { page: "automation"; host: string; id: string };

export function routeHash(route: Route): string {
  switch (route.page) {
    case "new":
      return route.parent ? `#/new/${encodeURIComponent(route.parent)}` : "#/";
    case "session":
      return `#/s/${encodeURIComponent(route.id)}`;
    case "review":
      return `#/s/${encodeURIComponent(route.id)}/review`;
    case "agents":
      return "#/agents";
    case "agent":
      return `#/agents/${encodeURIComponent(route.id)}`;
    case "agentSessions":
      return `#/agents/${encodeURIComponent(route.id)}/sessions`;
    case "agentEdit":
      return `#/agents/${encodeURIComponent(route.id)}/edit`;
    case "hosts": {
      const query = new URLSearchParams();
      if (route.host) query.set("host", route.host);
      if (route.tab) query.set("tab", route.tab);
      return `#/hosts${query.size ? `?${query}` : ""}`;
    }
    case "subscriptions":
      return "#/subscriptions";
    case "sessions":
      return "#/sessions";
    case "archivedSessions":
      return "#/sessions/archived";
    case "settings":
      return "#/settings";
    case "automations":
      return "#/automations";
    case "connectors":
      return "#/connectors";
    case "approvals":
      return "#/approvals";
    case "slack": {
      const query = new URLSearchParams();
      if (route.thread) query.set("thread", route.thread);
      if (route.focus) query.set("focus", route.focus);
      if (route.work) query.set("work", route.work);
      return `#/slack/${encodeURIComponent(route.team)}/${encodeURIComponent(route.channel)}${query.size ? `?${query}` : ""}`;
    }
    case "automation":
      return `#/automations/${encodeURIComponent(route.host)}/${encodeURIComponent(route.id)}`;
    default:
      return "#/";
  }
}

export function parseHash(hash: string): Route {
  try {
    const child = /^#\/new\/([^/]+)$/.exec(hash);
    if (child) return { page: "new", parent: decodeURIComponent(child[1]) };
    const r = /^#\/s\/([^/]+)\/review$/.exec(hash);
    if (r) return { page: "review", id: decodeURIComponent(r[1]) };
    const s = /^#\/s\/(.+)$/.exec(hash);
    if (s) return { page: "session", id: decodeURIComponent(s[1]) };
    const e = /^#\/agents\/([^/]+)\/edit$/.exec(hash);
    if (e) return { page: "agentEdit", id: decodeURIComponent(e[1]) };
    const sessions = /^#\/agents\/([^/]+)\/sessions$/.exec(hash);
    if (sessions) return { page: "agentSessions", id: decodeURIComponent(sessions[1]) };
    const g = /^#\/agents\/([^/]+)$/.exec(hash);
    if (g) return { page: "agent", id: decodeURIComponent(g[1]) };
    const k = /^#\/slack\/([^/?]+)\/([^/?]+)(?:\?(.*))?$/.exec(hash);
    if (k) {
      const query = new URLSearchParams(k[3]);
      const thread = query.get("thread");
      const focus = query.get("focus");
      const work = query.get("work");
      return {
        page: "slack",
        team: decodeURIComponent(k[1]),
        channel: decodeURIComponent(k[2]),
        ...(thread ? { thread } : {}),
        ...(focus ? { focus } : {}),
        ...(work ? { work } : {}),
      };
    }
    const a = /^#\/automations\/([^/]+)\/([^/]+)$/.exec(hash);
    if (a) return { page: "automation", host: decodeURIComponent(a[1]), id: decodeURIComponent(a[2]) };
  } catch {
    return { page: "new" };
  }
  if (hash.startsWith("#/hosts?")) {
    const query = new URLSearchParams(hash.slice("#/hosts?".length));
    const host = query.get("host");
    const tab = query.get("tab");
    return { page: "hosts", ...(host ? { host } : {}), ...(tab === "sessions" || tab === "engines" || tab === "system" ? { tab } : {}) };
  }
  if (hash === "#/approvals") return { page: "approvals" };
  if (hash === "#/subscriptions") return { page: "subscriptions" };
  if (hash === "#/sessions") return { page: "sessions" };
  if (hash === "#/sessions/archived") return { page: "archivedSessions" };
  if (hash === "#/agents" || hash === "#/assistant") return { page: "agents" };
  if (hash === "#/automations") return { page: "automations" };
  if (hash === "#/settings") return { page: "settings" };
  if (hash === "#/connectors") return { page: "connectors" };
  return hash === "#/hosts" ? { page: "hosts" } : { page: "new" };
}
