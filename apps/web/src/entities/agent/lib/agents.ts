import { ENGINE_NAME } from "@/entities/engine/@x/agent";
import { isSlack, slackFrom } from "@/entities/slack/@x/agent";
import type { Agent, AgentPresetColor, HostEntry, MessageOrigin, Models, SessionMeta } from "@/shared/api";

export const AGENT_COLORS: AgentPresetColor[] = ["blue", "green", "amber", "rose", "violet", "teal", "orange", "slate"];
export const AGENT_NAME_MAX = 40;
export const initial = (name: string) => (name.trim()[0] ?? "?").toUpperCase();

export const cleanName = (name: string) => name.trim().split(/\s+/).filter(Boolean).join(" ");

const INVISIBLE = /[\p{Cc}\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;

export function nameProblem(name: string, agents: Agent[], id?: string): string | null {
  const n = cleanName(name);
  if (!n) return "Give it a name.";
  if ([...n].length > AGENT_NAME_MAX) return `At most ${AGENT_NAME_MAX} characters.`;
  if (INVISIBLE.test(n)) return "No control or invisible characters.";
  if (agents.some((a) => a.id !== id && a.name.toLowerCase() === n.toLowerCase())) return `Another agent is already called ${n}.`;
  return null;
}

const HANDLE_CHAR = "[\\p{L}\\p{M}\\p{N}_-]";

export function handleBase(name: string): string {
  let out = "";
  let gap = false;
  for (const c of name) {
    if (!/[\p{L}\p{M}\p{N}_]/u.test(c)) {
      gap = true;
      continue;
    }
    if (!out && !/\p{L}/u.test(c)) continue;
    if (gap && out) out += "-";
    gap = false;
    out += c;
  }
  return out || "agent";
}

export function handleFor(name: string, agents: Agent[], id?: string): string {
  const taken = new Set(agents.filter((a) => a.id !== id).map((a) => handleOf(a).toLowerCase()));
  const old = agents.find((a) => a.id === id)?.handle;
  const base = handleBase(name);
  if (old && !taken.has(old.toLowerCase())) {
    const lo = old.toLowerCase();
    const lb = base.toLowerCase();
    if (lo === lb) return base;
    if (lo.startsWith(`${lb}-`) && /^\d+$/.test(lo.slice(lb.length + 1))) return old;
  }
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`.toLowerCase())) return `${base}-${n}`;
}

export const handleOf = (agent: Pick<Agent, "name" | "handle">): string => agent.handle || agent.name;

export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = new RegExp(`(^|\\s)@(${HANDLE_CHAR}*)$`, "u").exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[2].length - 1, query: m[2] };
}

export function matchAgents(agents: Agent[], query: string, max = 6): Agent[] {
  const q = query.toLowerCase();
  const words = (a: Agent) => [handleOf(a), a.name, ...a.name.split(/[^\p{L}\p{M}\p{N}_]+/u)].map((w) => w.toLowerCase());
  const starts = agents.filter((a) => words(a).some((w) => w.startsWith(q)));
  const contains = agents.filter((a) => !starts.includes(a) && words(a).some((w) => w.includes(q)));
  return [...starts, ...contains].slice(0, max);
}

export function insertMention(text: string, start: number, caret: number, handle: string): { text: string; caret: number } {
  const after = text.slice(caret).replace(new RegExp(`^${HANDLE_CHAR}*`, "u"), "");
  const head = `${text.slice(0, start)}@${handle} `;
  return { text: head + after.replace(/^ /, ""), caret: head.length };
}

export function leadingMention(text: string, agents: Agent[]): { agent: Agent; rest: string } | null {
  const m = new RegExp(`^\\s*@(${HANDLE_CHAR}+)(?=\\s|$)`, "u").exec(text);
  if (!m) return null;
  const agent = agents.find((a) => handleOf(a).toLowerCase() === m[1].toLowerCase());
  return agent ? { agent, rest: text.slice(m[0].length).trim() } : null;
}

export const agentHost = (agent: Pick<Agent, "host">): string => agent.host || "local";

export const onHost = <A extends Pick<Agent, "host">>(agents: A[], host: string): A[] => agents.filter((a) => agentHost(a) === host);

const bareId = (id: string) => id.slice(id.indexOf("~") + 1);

export function relocated(agents: Pick<Agent, "id">[], id: string): string | null {
  if (agents.some((a) => a.id === id)) return id;
  const same = agents.filter((a) => bareId(a.id) === bareId(id));
  return same.length === 1 ? same[0].id : null;
}

export function keptNote(agent: Pick<Agent, "id" | "host" | "name" | "handOverError">, hosts: HostEntry[]): string | null {
  const host = agentHost(agent);
  if (host === "local" || agent.id.includes("~")) return null;
  const h = hosts.find((x) => x.id === host);
  if (agent.handOverError) return `${agent.name} could not move to ${h?.name ?? "its host"}: ${agent.handOverError}`;
  if (h?.ownAgents !== false) return null;
  return `${agent.name} still lives on this Mac because ${h.name} runs an older Crew. Use Update Crew on ${h.name}'s card in Hosts so it lives there and answers from any Mac.`;
}

export function agentOf<A extends Pick<Agent, "id" | "chat" | "previous">>(
  agents: A[],
  s: Pick<SessionMeta, "id" | "agent" | "host"> | undefined,
): A | undefined {
  if (!s) return undefined;
  if (s.host && s.host !== "local") return agents.find((a) => a.chat === s.id || a.previous?.includes(s.id));
  return s.agent ? agents.find((a) => a.id === s.agent) : undefined;
}

export const isAgentConversation = (s: Pick<SessionMeta, "id" | "agent" | "host">, agents: Pick<Agent, "id" | "chat" | "previous">[]): boolean =>
  !!agentOf(agents, s);

export const isEarlierConversation = (agent: Agent, sessionId: string): boolean => agent.chat !== sessionId && !!agent.previous?.includes(sessionId);

export function agentWhere(agent: Agent, hostName: (id: string) => string, folder: string): string {
  const where = agent.cwd ? folder : "its own folder";
  return agentHost(agent) === "local" ? where : `${where} on ${hostName(agentHost(agent))}`;
}

export function moveNote(agent: Agent | undefined, host: string, hostName: (id: string) => string): string | null {
  if (!agent || agentHost(agent) === host) return null;
  const to = hostName(host);
  if (!agent.chat) return `It moves to ${to}.`;
  return `Its conversation stays on ${hostName(agentHost(agent))}, readable. The next message starts a new one on ${to} with its notes and the latest messages.`;
}

export function conversationOf(agent: Agent, sessions: Record<string, SessionMeta>): SessionMeta | undefined {
  return agent.chat ? sessions[agent.chat] : undefined;
}

const ago = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
};

export type AgentTone = "live" | "approval" | "needsYou" | "answered" | "ok" | "bad" | "quiet" | "offline";

export function agentStatus(
  agent: Agent,
  sessions: Record<string, SessionMeta>,
  now: number,
  seenAt = Infinity,
  offline?: string,
): { tone: AgentTone; text: string; sessionId: string | null } {
  const chat = conversationOf(agent, sessions);
  if (offline) return { tone: "offline", text: `${offline} is offline`, sessionId: chat?.id ?? null };
  if (!chat) return { tone: "quiet", text: "No messages yet", sessionId: null };
  const at = { sessionId: chat.id };
  if (chat.status === "needs_approval") return { tone: "approval", text: "Needs approval", ...at };
  if (chat.needsYou) return { tone: "needsYou", text: `Needs you · ${oneLine(chat.needsYou.message)}`, ...at };
  if (chat.status === "running") return { tone: "live", text: "Working…", ...at };
  if (chat.status === "queued") return { tone: "approval", text: "Waiting for room on the host", ...at };
  const when = ago(now - (chat.turnEndedAt ?? chat.updatedAt));
  if (chat.lastTurn === "failed") return { tone: "bad", text: `Failed ${when}`, ...at };
  if (chat.lastTurn === "interrupted") return { tone: "ok", text: `Stopped ${when}`, ...at };
  const unseen = (chat.turnEndedAt ?? 0) > seenAt;
  return { tone: unseen ? "answered" : "ok", text: `Answered ${when}${chat.lastMessage ? ` · ${chat.lastMessage}` : ""}`, ...at };
}

export function agentsAttention(
  agents: Agent[],
  sessions: Record<string, SessionMeta>,
  seenAt: (id: string) => number,
): "approval" | "needsYou" | "working" | "failed" | null {
  const tones = agents.map((a) => agentStatus(a, sessions, 0, conversationOf(a, sessions) ? seenAt(a.chat!) : Infinity).tone);
  const failedUnseen = agents.some((a) => {
    const c = conversationOf(a, sessions);
    return c?.lastTurn === "failed" && (c.turnEndedAt ?? 0) > seenAt(c.id);
  });
  if (tones.includes("approval")) return "approval";
  if (agents.some((a) => conversationOf(a, sessions)?.needsYou)) return "needsYou";
  if (tones.includes("live")) return "working";
  if (failedUnseen) return "failed";
  return null;
}

const oneLine = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");

export function originLabel(origin: MessageOrigin | undefined): { text: string; agentId: string | null } | null {
  if (!origin || origin.kind === "user") return null;
  const name = typeof origin.handle === "string" && origin.handle ? origin.handle : typeof origin.name === "string" && origin.name ? origin.name : null;
  const agentId = typeof origin.agentId === "string" ? origin.agentId : null;
  if (origin.kind === "agent") return { text: name ? `From @${name}` : "From another agent", agentId };
  if (origin.kind === "agentReply") return { text: name ? `Reply from @${name}` : "Reply from another agent", agentId };
  if (isSlack(origin) && origin.fromCrew !== true) return { text: slackFrom(origin), agentId: null };
  return null;
}

export function runsOn(agent: Agent, models: Models, permissionLabel: string, account?: string | null): string {
  const list = models[agent.engine] ?? [];
  const fallback = list.find((m) => m.isDefault) ?? list[0];
  const model = agent.model ? (list.find((m) => m.id === agent.model)?.name ?? agent.model) : (fallback?.name ?? `${ENGINE_NAME[agent.engine]} default`);
  const effort = agent.effort ? agent.effort[0].toUpperCase() + agent.effort.slice(1) : "";
  return [model, account, effort, permissionLabel].filter(Boolean).join(" · ");
}

export function agentChoice(agent: Pick<Agent, "engine" | "model" | "effort">, models: Models): { engine: Agent["engine"]; model: string; effort: string } {
  const list = models[agent.engine] ?? [];
  const m = agent.model ? list.find((x) => x.id === agent.model) : (list.find((x) => x.isDefault) ?? list[0]);
  if (!m) return { engine: agent.engine, model: agent.model, effort: agent.effort };
  const effort = m.efforts.includes(agent.effort) ? agent.effort : (m.defaultEffort ?? m.efforts[0] ?? agent.effort);
  return { engine: agent.engine, model: m.id, effort };
}

export function hostChange(agent: Pick<Agent, "engine" | "model" | "account">, host: string, models: Models, accounts: string[]): Partial<Agent> {
  const listed = (models[agent.engine] ?? []).some((m) => m.id === agent.model);
  return { host, cwd: "", model: listed ? agent.model : "", account: accounts.includes(agent.account) ? agent.account : "default" };
}
