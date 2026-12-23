import type { Agent, HostEntry, SessionMeta, SlackAgentApp, SlackConversation } from "./protocol";
import type { Route } from "./store";
import { ENGINE_NAME } from "./engines";
import { hiddenFromSidebar } from "./automations";
import type { RowState } from "./rowState";
import { handleOf, isAgentConversation } from "./agents";
import { withoutMateDms } from "./slackInbox";

export type Attention = "Needs attention" | "Answered" | "Unread";

export interface NavigationEntry {
  id: string;
  title: string;
  detail: string;
  /** Matched by search but not shown. */
  search?: string;
  group: "Sessions" | "Mates" | "Pages" | "Slack" | Attention;
  mark?: RowState;
  engine?: SessionMeta["engine"];
  route?: Route;
  action?: "import";
}

const PAGES: NavigationEntry[] = [
  { id: "new", title: "New session", detail: "Start a conversation", group: "Pages", route: { page: "new" } },
  // Switchy's page became this one; the old name still finds it.
  { id: "agents", title: "Mates", detail: "Your named mates: @mention them anywhere, or in Slack", search: "agents agent bots switchy assistant ask", group: "Pages", route: { page: "agents" } },
  { id: "approvals", title: "Approvals", detail: "What sessions and mates wait on you for", search: "approve allow deny questions waiting needs approval permission", group: "Pages", route: { page: "approvals" } },
  { id: "automations", title: "Automations", detail: "Scheduled work and runs", group: "Pages", route: { page: "automations" } },
  { id: "connectors", title: "Connectors", detail: "MCP servers and connections", group: "Pages", route: { page: "connectors" } },
  { id: "settings", title: "Settings", detail: "Hosts, subscriptions, connectors, notifications and sidebar", group: "Pages", route: { page: "settings" } },
  { id: "hosts", title: "Hosts", detail: "Local and remote machines", group: "Pages", route: { page: "hosts" } },
  { id: "subscriptions", title: "Subscriptions", detail: "Accounts and usage across hosts", group: "Pages", route: { page: "subscriptions" } },
  { id: "sessions", title: "Sessions", detail: "Browse your conversations", group: "Pages", route: { page: "sessions" } },
  { id: "archivedSessions", title: "Archived sessions", detail: "Open or restore past sessions", group: "Pages", route: { page: "archivedSessions" } },
  { id: "import", title: "Import", detail: "Claude Code sessions", group: "Pages", action: "import" },
];

/** Search the whole session catalog, including archived conversations and runs.
 *  The empty query lists recent sessions the sidebar shows: an hourly
 *  automation's archived runs would otherwise be all of them. */
export function navigationEntries(sessions: SessionMeta[], context: { localName: string; hosts: Pick<HostEntry, "id" | "name">[]; slackInbox?: SlackConversation[]; slack?: { agentApps?: Record<string, SlackAgentApp> } | null; agents?: Pick<Agent, "id" | "name" | "handle" | "about" | "chat" | "previous" | "host">[] }, query: string, attention: (s: SessionMeta) => Attention | undefined = () => undefined, markFor: (s: SessionMeta) => RowState | undefined = () => undefined): NavigationEntry[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = (e: NavigationEntry) => words.every((word) => `${e.title} ${e.detail} ${e.search ?? ""}`.toLowerCase().includes(word));
  // Agents' conversations are reached through their agent, below.
  const own = sessions.filter((s) => !isAgentConversation(s, context.agents ?? []));
  const ranked = own.map((session) => ({ session, mark: words.length ? undefined : attention(session) }));
  const recent = ranked.filter(({ session, mark }) =>
    words.length || mark === "Needs attention" || (!session.archived && !hiddenFromSidebar(session)),
  ).sort((a, b) => b.session.updatedAt - a.session.updatedAt || a.session.id.localeCompare(b.session.id));
  const rows = recent.map(({ session: s, mark }): NavigationEntry => {
    const host = s.host === "local" ? context.localName : context.hosts.find((h) => h.id === s.host)?.name ?? s.host;
    // A worktree's path is mostly yardd's data dir, which pushed the branch out
    // of view: show the repository's name, and keep the full paths searchable.
    const folder = s.repo || s.cwd;
    const name = folder.replace(/\/+$/, "").split("/").pop() || folder;
    return {
      id: `session-${s.id}`, title: s.title, group: mark ?? "Sessions", route: { page: "session", id: s.id },
      mark: markFor(s), engine: s.engine,
      detail: [ENGINE_NAME[s.engine], host, name, s.branch, s.group, s.archived && "Archived", s.automation && "Automation"].filter(Boolean).join(" · "),
      search: [s.cwd, s.repo].filter(Boolean).join(" "),
    };
  }).filter(matches);
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const agents = (context.agents ?? [])
    .map((a): NavigationEntry => {
      // A host's agent names its host, as a remote session's row does.
      const host = a.host && a.host !== "local" ? (context.hosts.find((h) => h.id === a.host)?.name ?? a.host) : "";
      const chat = a.chat ? byId.get(a.chat) : undefined;
      const mark = chat && !words.length ? attention(chat) : undefined;
      return { id: `agent-${a.id}`, title: a.name, detail: [a.about || "Mate", host].filter(Boolean).join(" · "), search: `@${handleOf(a)} agent ${host}`, group: mark ?? "Mates", mark: chat ? markFor(chat) : undefined, engine: chat?.engine, route: { page: "agent", id: a.id } };
    })
    .filter(matches);
  // Enter should open Sessions even when earlier page descriptions mention sessions.
  const title = words.join(" ");
  const pages = PAGES.filter(matches).sort((a, b) =>
    Number(b.title.toLowerCase() === title) - Number(a.title.toLowerCase() === title),
  );
  // The empty palette is for Crew work; a Slack conversation shows after a search.
  const slack = withoutMateDms(context.slackInbox ?? [], context.agents ?? [], context.slack?.agentApps)
    .map((c): NavigationEntry => ({
      id: `slack-${c.team}/${c.id}`,
      title: c.name,
      detail: ["Slack", c.previewFrom && c.preview ? `${c.previewFrom}: ${c.preview}` : c.preview].filter(Boolean).join(" · "),
      group: "Slack",
      mark: c.unread > 0 ? "unread" : undefined,
      route: { page: "slack", team: c.team, channel: c.id },
    }))
    .filter(matches)
    .slice(0, 8);
  if (words.length) return [...pages, ...agents, ...slack, ...rows.slice(0, 40)];
  const conversations = [...rows, ...agents];
  const live = (entry: NavigationEntry) => entry.mark === "working" || entry.mark === "queued" || entry.mark === "failed";
  return [
    ...conversations.filter((entry) => entry.group === "Needs attention"),
    ...conversations.filter((entry) => entry.group === "Answered"),
    ...conversations.filter((entry) => entry.group === "Unread"),
    ...rows.filter((entry) => entry.group === "Sessions" && live(entry)),
    ...rows.filter((entry) => entry.group === "Sessions" && !live(entry)).slice(0, 8),
    ...agents.filter((entry) => entry.group === "Mates"),
    ...pages,
  ];
}

/** The highlighted row, followed by id; the top row when it is gone or none was picked. */
export function selectedIndex(rows: Pick<NavigationEntry, "id">[], active: string | null): number {
  const i = active === null ? -1 : rows.findIndex((r) => r.id === active);
  return i < 0 ? 0 : i;
}

/** Keep the Mac's Ctrl-K editing shortcut and composition keys intact. */
export function navigationShortcut(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "repeat" | "isComposing">, mac: boolean): boolean {
  return e.key.toLowerCase() === "k" && (e.metaKey || (!mac && e.ctrlKey)) && !e.shiftKey && !e.altKey && !e.repeat && !e.isComposing;
}

/** Cmd-[ and Cmd-] (Ctrl off Apple platforms) walk the app's history, as Go
 *  back and Go forward do. The character on the key decides, so a Brazilian
 *  keyboard's [ works; a layout with no [ at all (Cyrillic) uses the key where
 *  a US keyboard has it, as browsers do for their own Back. A terminal reads
 *  Ctrl-[ as Escape and Ctrl-] as a control character, so it keeps them. */
export function historyShortcut(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing">, mac: boolean, inTerminal = false): "back" | "forward" | undefined {
  if (e.shiftKey || e.altKey || e.isComposing) return;
  if (mac ? !e.metaKey || e.ctrlKey : e.metaKey === e.ctrlKey) return;
  if (inTerminal && e.ctrlKey) return;
  const nonLatin = e.key.length === 1 && e.key.charCodeAt(0) > 127;
  if (e.key === "[" || (nonLatin && e.code === "BracketLeft")) return "back";
  if (e.key === "]" || (nonLatin && e.code === "BracketRight")) return "forward";
}
