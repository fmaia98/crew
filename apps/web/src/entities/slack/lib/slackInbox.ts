import type { SlackAgentApp, SlackConversation, SlackMessage, SlackPage, SlackPlace } from "@/shared/api";
import type { Route } from "@/shared/config";

export const pageKey = (team: string, channel: string, thread?: string | null) => (thread ? `${team}/${channel}/${thread}` : `${team}/${channel}`);

const byTs = (a: SlackMessage, b: SlackMessage) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0);

function upsert(list: SlackMessage[], m: SlackMessage): SlackMessage[] {
  const i = list.findIndex((x) => x.ts === m.ts);
  if (i >= 0) return list.map((x, j) => (j === i ? m : x));
  return [...list, m].sort(byTs);
}

export function mergePage(
  old: SlackPage | undefined,
  messages: SlackMessage[],
  users: Record<string, string>,
  more: boolean,
  older: boolean,
  faces: Record<string, string> = {},
): SlackPage {
  let list = old?.messages ?? [];
  for (const m of messages) list = upsert(list, m);
  const known = !!old?.messages.length;
  return { messages: list, users: { ...old?.users, ...users }, faces: { ...old?.faces, ...faces }, more: older || !known ? more : old!.more, loading: false };
}

export const topLevel = (m: SlackMessage) => !m.threadTs || m.subtype === "thread_broadcast";

export function applyMessage(
  pages: Record<string, SlackPage>,
  team: string,
  channel: string,
  m: SlackMessage,
  users: Record<string, string>,
  faces: Record<string, string> = {},
): Record<string, SlackPage> {
  const keys = [topLevel(m) ? pageKey(team, channel) : null, m.threadTs ? pageKey(team, channel, m.threadTs) : null, pageKey(team, channel, m.ts)].filter(
    (k): k is string => !!k,
  );
  let next = pages;
  for (const key of keys) {
    const page = next[key];
    if (!page) continue;
    next = { ...next, [key]: { ...page, messages: upsert(page.messages, m), users: { ...page.users, ...users }, faces: { ...page.faces, ...faces } } };
  }
  return next;
}

export function slackImportConversations(list: SlackConversation[]): SlackConversation[] {
  return list.filter((c) => c.kind === "im" || c.kind === "mpim" || c.imported !== false || c.favorite);
}

export function mateOfDm(
  c: Pick<SlackConversation, "kind" | "team" | "peer">,
  agents: { id: string }[],
  apps: Record<string, SlackAgentApp> | undefined,
): string | undefined {
  if (c.kind !== "im" || !c.peer) return undefined;
  return agents.find((a) => {
    const app = apps?.[a.id];
    return !!app?.ownerDmSync && app.teamId === c.team && app.botUser === c.peer;
  })?.id;
}

export function withoutMateDms<C extends Pick<SlackConversation, "kind" | "team" | "peer">>(
  list: C[],
  agents: { id: string }[],
  apps: Record<string, SlackAgentApp> | undefined,
): C[] {
  return list.filter((c) => !mateOfDm(c, agents, apps));
}

export function mateOfSlackRoute(
  route: Route,
  inbox: SlackConversation[],
  agents: { id: string }[],
  apps: Record<string, SlackAgentApp> | undefined,
): string | undefined {
  if (route.page !== "slack" || route.thread) return undefined;
  const c = inbox.find((x) => x.team === route.team && x.id === route.channel);
  return c ? mateOfDm(c, agents, apps) : undefined;
}

export type SlackFormat = "bold" | "italic" | "strike" | "code" | "block" | "quote" | "bullets" | "numbers";
const WRAP: Partial<Record<SlackFormat, [string, string, string]>> = {
  bold: ["*", "*", "bold"],
  italic: ["_", "_", "italic"],
  strike: ["~", "~", "strikethrough"],
  code: ["`", "`", "code"],
  block: ["```\n", "\n```", "code"],
};
export function applyFormat(text: string, start: number, end: number, format: SlackFormat): { text: string; start: number; end: number } {
  const wrap = WRAP[format];
  if (wrap) {
    const [open, close, placeholder] = wrap;
    const inner = text.slice(start, end) || placeholder;
    return { text: text.slice(0, start) + open + inner + close + text.slice(end), start: start + open.length, end: start + open.length + inner.length };
  }
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const nl = text.indexOf("\n", end);
  const to = nl < 0 ? text.length : nl;
  const lines = text.slice(from, to).split("\n");
  const out = lines.map((line, i) => (format === "quote" ? `> ${line}` : format === "bullets" ? `• ${line}` : `${i + 1}. ${line}`)).join("\n");
  return { text: text.slice(0, from) + out + text.slice(to), start: from + out.length, end: from + out.length };
}

export function applyLink(text: string, start: number, end: number, url: string, label: string): { text: string; start: number; end: number } {
  const clean = label.replace(/[[\]|\n]/g, " ").trim();
  const link = clean && clean !== url ? `[${clean}](${url})` : url;
  return { text: text.slice(0, start) + link + text.slice(end), start: start + link.length, end: start + link.length };
}

export function linkUrl(typed: string): string | null {
  const t = typed.trim();
  const url = /^https?:\/\//i.test(t) ? t : /^[^\s/]+\.[^\s]+$/.test(t) ? `https://${t}` : "";
  return url && !/[\s|<>]/.test(url) ? url : null;
}

export function startsGroup(prev: SlackMessage | undefined, m: SlackMessage): boolean {
  if (!prev) return true;
  const author = (x: SlackMessage) => x.user || x.username || "";
  if (author(prev) !== author(m)) return true;
  const a = Number(prev.ts) * 1000;
  const b = Number(m.ts) * 1000;
  return b - a > 5 * 60_000 || new Date(a).toDateString() !== new Date(b).toDateString();
}

export interface CallableAgent {
  id: string;
  name: string;
  handle: string;
  person?: true;
  face?: string;
}

export function mentionablePeople(people: { id: string; name: string; face: string }[]): CallableAgent[] {
  return people.map((p) => ({ id: p.id, name: p.name, handle: p.name, person: true as const, ...(p.face ? { face: p.face } : {}) }));
}

const PEOPLE_OFFERED = 8;

export function suggestMentions(agents: CallableAgent[], people: CallableAgent[], query: string): CallableAgent[] {
  return [...suggestAgents(agents, query), ...suggestAgents(people, query).slice(0, PEOPLE_OFFERED)];
}

export function mentionedPeople(text: string, people: CallableAgent[], picked: string[] = []): CallableAgent[] {
  const byName = new Map<string, CallableAgent>();
  for (const p of people) {
    const had = byName.get(p.name);
    if (!had || (picked.includes(p.id) && !picked.includes(had.id))) byName.set(p.name, p);
  }
  let rest = text;
  const out: CallableAgent[] = [];
  for (const p of [...byName.values()].sort((a, b) => b.name.length - a.name.length)) {
    const at = `@${p.name}`;
    let found = false;
    let from = 0;
    for (let i = rest.indexOf(at, from); i >= 0; i = rest.indexOf(at, from)) {
      const end = i + at.length;
      const alone = !/[\p{L}\p{N}]/u.test(rest[i - 1] ?? "") && !/[\p{L}\p{N}]/u.test(rest[end] ?? "");
      if (alone) {
        found = true;
        rest = rest.slice(0, i) + " ".repeat(at.length) + rest.slice(end);
      }
      from = end;
    }
    if (found) out.push(p);
  }
  return out;
}

export function callableAgents(agents: { id: string; name: string }[], apps: Record<string, SlackAgentApp> | undefined, team: string): CallableAgent[] {
  return agents.flatMap((a) => {
    const app = apps?.[a.id];
    return app && app.step === "ready" && app.teamId === team && app.handle && app.botUser ? [{ id: a.id, name: a.name, handle: app.handle }] : [];
  });
}

export function mentionQuery(text: string, caret: number): string | null {
  const m = /(?:^|\s)@([a-z0-9._-]*)$/i.exec(text.slice(0, caret));
  return m ? m[1].toLowerCase() : null;
}

export function suggestAgents(agents: CallableAgent[], query: string): CallableAgent[] {
  const fields = (a: CallableAgent) => [a.handle.toLowerCase(), a.name.toLowerCase()];
  const rank = (a: CallableAgent) => (a.handle === query ? 0 : fields(a).some((f) => f.startsWith(query)) ? 1 : 2);
  return agents.filter((a) => fields(a).some((f) => f.includes(query))).sort((a, b) => rank(a) - rank(b));
}

export type ComposerKey = { do: "move"; to: number } | { do: "pick"; agent: CallableAgent } | { do: "close" } | { do: "send" } | null;
export function composerKey(
  e: { key: string; shiftKey: boolean; composing: boolean },
  offered: CallableAgent[],
  active: number,
  query: string | null,
): ComposerKey {
  if (e.composing) return null;
  const enter = e.key === "Enter" && !e.shiftKey;
  if (offered.length) {
    const at = Math.min(active, offered.length - 1);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") return { do: "move", to: (at + (e.key === "ArrowDown" ? 1 : offered.length - 1)) % offered.length };
    if (e.key === "Escape") return { do: "close" };
    if (enter && offered[at].handle === query) return { do: "send" };
    if (enter || (e.key === "Tab" && !e.shiftKey)) return { do: "pick", agent: offered[at] };
  }
  return enter ? { do: "send" } : null;
}

const literal = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

export function calledAgents(text: string, agents: CallableAgent[]): string[] {
  return agents.filter((a) => !a.person && new RegExp(`(^|[^a-z0-9._-])@${literal(a.handle)}(?![a-z0-9_-])(?!\\.[a-z0-9_-])`, "i").test(text)).map((a) => a.id);
}

export function initials(name: string): string {
  const words = name
    .replace(/^[@#]/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

export function slackPlaceRoute(place: SlackPlace, inbox: SlackConversation[]): Extract<Route, { page: "slack" }> | undefined {
  const [team, channel, thread] = place.key.split("/");
  if (!inbox.some((c) => c.team === team && c.id === channel)) return;
  return { page: "slack", team, channel, ...(thread ? { thread } : {}) };
}
