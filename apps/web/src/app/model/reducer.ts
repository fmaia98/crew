import { relocated } from "@/entities/agent";
import { mergePages } from "@/entities/host";
import { applyEvent } from "@/entities/session";
import { applyMessage, mateOfSlackRoute, mergePage, pageKey } from "@/entities/slack";
import { branchKey, EMPTY_MODELS, hostErrorText, hostOnline, loginKey, mcpAuthKey, mcpKey, type State, slackSource, type Thread } from "@/entities/yard";
import {
  type Agent,
  type AgentEvent,
  type Automation,
  type BranchList,
  type ClaudeSessionList,
  type DirList,
  type EngineStates,
  type HostEntry,
  type HostInstallMsg,
  hostOf,
  type Item,
  type LoginState,
  type McpAuthState,
  type McpStatus,
  type PressureEpisode,
  type SessionMeta,
  type SlackConversation,
  type SlackMessage,
  type SlackSync,
  type SlackView,
} from "@/shared/api";
import type { Route } from "@/shared/config";

type Action =
  | { t: "socket"; connected: boolean }
  | { t: "route"; route: Route }
  | { t: "dismiss" }
  | { t: "deciding"; sessionId: string; requestId: string }
  | { t: "pressureLoading"; host: string }
  | { t: "server"; msg: any };

const emptyThread = (): Thread => ({ next: -1, items: [], early: [] });

const NO_CONVERSATIONS: SlackConversation[] = [];

function settleSlack(prev: State, next: State): State {
  if (prev.slack === next.slack && prev.slackSides === next.slackSides && prev.hosts === next.hosts) return next;
  const from = slackSource(next);
  const side = next.slackSides[from ?? "local"];
  const inbox = side?.inbox ?? NO_CONVERSATIONS;
  const sync = side?.sync ?? null;
  if (from === next.slackFrom && inbox === next.slackInbox && sync === next.slackSync) return next;
  return { ...next, slackFrom: from, slackInbox: inbox, slackSync: sync, slackPages: from !== next.slackFrom || !inbox.length ? {} : next.slackPages };
}

export function reduce(state: State, action: Action): State {
  return mateDm(settleSlack(state, reduceAction(state, action)));
}

function mateDm(state: State): State {
  const mate = mateOfSlackRoute(state.route, state.slackInbox, state.agents, state.slack?.agentApps);
  return mate ? go(state, { page: "agent", id: mate }) : state;
}

function reduceAction(state: State, action: Action): State {
  switch (action.t) {
    case "socket":
      return action.connected
        ? { ...state, connected: true }
        : { ...state, connected: false, threads: {}, mcp: without(state.mcp, (key) => !!state.mcp[key].loading) };
    case "route":
      return go(state, action.route);
    case "dismiss":
      return { ...state, error: null, notice: null };
    case "pressureLoading": {
      const old = state.pressureOlder[action.host];
      return { ...state, pressureOlder: { ...state.pressureOlder, [action.host]: { episodes: old?.episodes ?? [], more: old?.more ?? true, loading: true } } };
    }
    case "deciding": {
      const thread = state.threads[action.sessionId];
      if (!thread) return state;
      const items = thread.items.map((it) => (it.kind === "approval" && it.requestId === action.requestId ? { ...it, sending: true } : it));
      return { ...state, threads: { ...state.threads, [action.sessionId]: { ...thread, items } } };
    }
    case "server":
      return restored(reduceServer(state, action.msg));
  }
}

function releaseApprovals(threads: Record<string, Thread>): Record<string, Thread> {
  const out: Record<string, Thread> = {};
  for (const [id, thread] of Object.entries(threads)) {
    const held = thread.items.some((it) => it.kind === "approval" && it.sending);
    out[id] = held ? { ...thread, items: thread.items.map((it) => (it.kind === "approval" && it.sending ? { ...it, sending: false } : it)) } : thread;
  }
  return out;
}

export function go(state: State, route: Route): State {
  if (route.page === "session" && !state.sessions[route.id]) return { ...state, route: { page: "new" }, restore: route.id };
  return { ...state, route: followAgent(state.agents, route), restore: null };
}

function followAgent(agents: Agent[], route: Route): Route {
  if (route.page !== "agent" && route.page !== "agentEdit") return route;
  const id = relocated(agents, route.id);
  return id && id !== route.id ? { ...route, id } : route;
}

function restored(state: State): State {
  return state.restore && state.sessions[state.restore] ? { ...state, route: { page: "session", id: state.restore }, restore: null } : state;
}

function without<T>(rec: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !drop(k)));
}

function replaceHostSessions(state: State, host: string, list: SessionMeta[]): State {
  const gone = (id: string) => hostOf(state.sessions[id]) === host;
  const sessions = without(state.sessions, gone);
  for (const s of list) sessions[s.id] = s;
  const threads = without(state.threads, gone);
  const route = state.route.page === "session" && !sessions[state.route.id] ? ({ page: "new" } as Route) : state.route;
  return { ...state, sessions, threads, route, hostEpoch: state.hostEpoch + 1 };
}

function reduceServer(state: State, msg: any): State {
  switch (msg.op) {
    case "mobile.status":
      return msg.hostId ? { ...state, hostMobile: { ...state.hostMobile, [msg.hostId]: msg.mobile } } : { ...state, mobile: msg.mobile };
    case "agents": {
      if (msg.hostId) return state;
      const agents = (msg.agents as Agent[] | undefined) ?? [];
      return { ...state, agents, route: followAgent(agents, state.route) };
    }
    case "slack":
      return msg.hostId ? state : { ...state, slack: msg.slack as SlackView };
    case "slack.inbox": {
      const side = (msg.hostId as string | undefined) ?? "local";
      const list = (msg.conversations as SlackConversation[] | undefined) ?? [];
      return { ...state, slackSides: { ...state.slackSides, [side]: { inbox: list, sync: state.slackSides[side]?.sync ?? null } } };
    }
    case "slack.inbox.sync": {
      const side = (msg.hostId as string | undefined) ?? "local";
      return {
        ...state,
        slackSides: {
          ...state.slackSides,
          [side]: { inbox: state.slackSides[side]?.inbox ?? NO_CONVERSATIONS, sync: (msg.sync as SlackSync | undefined) ?? null },
        },
      };
    }
    case "slack.inbox.loading": {
      const key = pageKey(msg.team, msg.channel, msg.thread);
      const old = state.slackPages[key];
      return {
        ...state,
        slackPages: {
          ...state.slackPages,
          [key]: { messages: old?.messages ?? [], users: old?.users ?? {}, faces: old?.faces ?? {}, more: old?.more ?? false, loading: true },
        },
      };
    }
    case "slack.inbox.messages": {
      if (((msg.hostId as string | undefined) ?? null) !== state.slackFrom) return state;
      const key = pageKey(msg.team, msg.channel, msg.thread);
      const page = mergePage(state.slackPages[key], (msg.messages as SlackMessage[]) ?? [], msg.users ?? {}, !!msg.more, !!msg.before, msg.faces ?? {});
      return { ...state, slackPages: { ...state.slackPages, [key]: page } };
    }
    case "slack.inbox.message":
      if (((msg.hostId as string | undefined) ?? null) !== state.slackFrom) return state;
      return { ...state, slackPages: applyMessage(state.slackPages, msg.team, msg.channel, msg.message as SlackMessage, msg.users ?? {}, msg.faces ?? {}) };
    case "snapshot": {
      const hosts = (msg.hosts ?? []) as HostEntry[];
      const known = new Set(hosts.map((h) => h.id));
      const next = replaceHostSessions({ ...state, hosts }, "local", msg.sessions as SessionMeta[]);
      const sessions = without(next.sessions, (id) => {
        const h = hostOf(next.sessions[id]);
        return h !== "local" && !known.has(h);
      });
      const route = next.route.page === "session" && !sessions[next.route.id] ? ({ page: "new" } as Route) : next.route;
      return {
        ...next,
        mobile: msg.mobile ?? { configured: false },
        slack: (msg.slack as SlackView | undefined) ?? null,
        slackSides: {
          ...next.slackSides,
          local: { inbox: (msg.slackInbox as SlackConversation[] | undefined) ?? [], sync: (msg.slackSync as SlackSync | undefined) ?? null },
        },
        agents: (msg.agents as Agent[] | undefined) ?? [],
        sessions,
        route,
        linkDown: {},
        models: { ...state.models, local: msg.models ?? EMPTY_MODELS },
        usage: { ...state.usage, local: msg.usage ?? {} },
        accounts: { ...state.accounts, local: msg.accounts ?? [] },
        host: msg.host ? { ...state.host, local: msg.host } : state.host,
        localName: msg.hostName ?? "",
        home: { ...state.home, local: msg.home ?? "" },
        workspace: { ...state.workspace, local: msg.workspace || msg.home || "" },
        engines: without(state.engines, (h) => h === "local"),
        automations: { ...state.automations, local: (msg.automations as Automation[] | undefined) ?? [] },
      };
    }
    case "host.snapshot": {
      const id = msg.hostId as string;
      const next = replaceHostSessions(state, id, msg.sessions as SessionMeta[]);
      return {
        ...next,
        linkDown: { ...state.linkDown, [id]: false },
        hostMobile: msg.mobile ? { ...next.hostMobile, [id]: msg.mobile } : next.hostMobile,
        models: { ...state.models, [id]: msg.models ?? EMPTY_MODELS },
        usage: { ...state.usage, [id]: msg.usage ?? {} },
        accounts: { ...state.accounts, [id]: msg.accounts ?? [] },
        host: msg.host ? { ...state.host, [id]: msg.host } : state.host,
        home: { ...state.home, [id]: msg.home ?? "" },
        workspace: { ...state.workspace, [id]: msg.workspace || msg.home || "" },
        engines: without(state.engines, (h) => h === id),
        automations: { ...state.automations, [id]: (msg.automations as Automation[] | undefined) ?? [] },
        slackSides: {
          ...state.slackSides,
          [id]: { inbox: (msg.slackInbox as SlackConversation[] | undefined) ?? [], sync: (msg.slackSync as SlackSync | undefined) ?? null },
        },
      };
    }
    case "accounts":
      return { ...state, accounts: { ...state.accounts, [msg.hostId ?? "local"]: msg.accounts ?? [] } };
    case "host.down":
      return {
        ...state,
        linkDown: { ...state.linkDown, [msg.hostId]: true },
        mcp: without(state.mcp, (key) => key.startsWith(`${msg.hostId}\n`) && !!state.mcp[key].loading),
      };
    case "hosts": {
      const hosts = msg.hosts as HostEntry[];
      const known = new Set(["local", ...hosts.map((h) => h.id)]);
      const gone = (id: string) => !known.has(hostOf(state.sessions[id]));
      const sessions = without(state.sessions, gone);
      const route = state.route.page === "session" && !sessions[state.route.id] ? ({ page: "new" } as Route) : state.route;
      return {
        ...state,
        hosts,
        sessions,
        route,
        threads: without(state.threads, gone),
        host: without(state.host, (h) => !known.has(h)),
        models: without(state.models, (h) => !known.has(h)),
        accounts: without(state.accounts, (h) => !known.has(h)),
        automations: without(state.automations, (h) => !known.has(h)),
        hostMobile: without(state.hostMobile, (h) => !known.has(h)),
      };
    }
    case "session":
      return { ...state, sessions: { ...state.sessions, [msg.session.id]: msg.session } };
    case "session.deleted": {
      const id = msg.sessionId as string;
      const { [id]: _s, ...sessions } = state.sessions;
      const { [id]: _t, ...threads } = state.threads;
      const { [id]: _c, ...changes } = state.changes;
      const { [id]: _p, ...procs } = state.procs;
      const route = state.route.page === "session" && state.route.id === id ? ({ page: "new" } as Route) : state.route;
      return { ...state, sessions, threads, changes, procs, route };
    }
    case "created":
      return { ...state, route: { page: "session", id: msg.sessionId }, restore: null };
    case "models":
      return { ...state, models: { ...state.models, [msg.hostId ?? "local"]: msg.models } };
    case "usage":
      return { ...state, usage: { ...state.usage, [msg.hostId ?? "local"]: msg.usage } };
    case "host":
      return { ...state, host: { ...state.host, [msg.hostId ?? "local"]: msg.host } };
    case "changes":
      return { ...state, changes: { ...state.changes, [msg.sessionId]: msg.changes } };
    case "pr":
      return { ...state, pr: { ...state.pr, [msg.sessionId]: msg.pr } };
    case "session.procs":
      return { ...state, procs: { ...state.procs, [msg.sessionId]: msg.procs } };
    case "host.pressure": {
      const id = msg.hostId ?? "local";
      const old = state.pressureOlder[id]?.episodes ?? [];
      return {
        ...state,
        pressureOlder: {
          ...state.pressureOlder,
          [id]: { episodes: mergePages(old, (msg.episodes as PressureEpisode[]) ?? []), more: !!msg.more, loading: false },
        },
      };
    }
    case "error": {
      if (msg.for === "engines.status" || msg.for === "session.procs") return state;
      if (msg.for === "host.pressure") {
        const id = msg.hostId ?? "local";
        return {
          ...state,
          pressureOlder: { ...state.pressureOlder, [id]: { episodes: state.pressureOlder[id]?.episodes ?? [], more: false, loading: false } },
        };
      }
      if (msg.for === "session.import") return { ...state, importError: msg.message };
      if (msg.for === "mcp.add" || msg.for === "mcp.remove") {
        const host = msg.hostId ?? "local";
        const hidden = host !== "local" && !hostOnline(state, host);
        const mcpChange = { ...state.mcpChange };
        for (const [key, ch] of Object.entries(mcpChange)) {
          if (!key.startsWith(`${host}\n`) || (ch.state !== "adding" && ch.state !== "removing")) continue;
          if (hidden && ch.state === "adding") delete mcpChange[key];
          else mcpChange[key] = { state: "failed", error: msg.message };
        }
        return hidden ? { ...state, mcpChange, error: msg.message, errorCount: state.errorCount + 1 } : { ...state, mcpChange };
      }
      if (typeof msg.for === "string" && msg.for.startsWith("mcp.")) {
        const host = msg.hostId ?? "local";
        const error = /unknown op/.test(msg.message ?? "")
          ? "This host's Crew is older and cannot list connectors. Update it from the Hosts page."
          : msg.message;
        const mcp = { ...state.mcp };
        const target = typeof msg.engine === "string" ? mcpKey(host, msg.engine, msg.account ?? "default") : null;
        for (const [key, st] of Object.entries(mcp)) {
          if (st.loading && (target ? key === target : key.startsWith(`${host}\n`))) mcp[key] = { ...st, loading: false, error };
        }
        return { ...state, mcp };
      }
      const threads = msg.for === "session.approve" ? releaseApprovals(state.threads) : state.threads;
      const error = hostErrorText(state, msg.hostId, msg.message);
      return { ...state, threads, error, errorCount: state.errorCount + 1 };
    }
    case "git.branches": {
      const reply = msg as BranchList;
      return { ...state, branches: { ...state.branches, [branchKey(reply.hostId ?? "local", reply.cwd)]: reply } };
    }
    case "host.install": {
      const m = msg as HostInstallMsg;
      const prev = state.installs[m.hostId];
      const base = prev?.running ? prev : { lines: [], running: true };
      const next = m.done
        ? { ...(prev ?? base), running: false, ok: !!m.ok }
        : { ...base, running: true, ok: undefined, lines: [...base.lines, m.line ?? ""].slice(-200) };
      return { ...state, installs: { ...state.installs, [m.hostId]: next } };
    }
    case "automations":
      return { ...state, automations: { ...state.automations, [msg.hostId ?? "local"]: msg.automations as Automation[] } };
    case "engines":
      return {
        ...state,
        engines: { ...state.engines, [msg.hostId ?? "local"]: { ...msg.engines, accounts: msg.accounts ?? {} } as EngineStates },
      };
    case "login": {
      const key = loginKey(msg.hostId ?? "local", msg.engine, msg.account);
      const { op: _op, hostId: _h, engine: _e, account: _a, ...login } = msg;
      return { ...state, logins: { ...state.logins, [key]: login as LoginState } };
    }
    case "mcp": {
      const key = mcpKey(msg.hostId ?? "local", msg.engine, msg.account);
      const { op: _op, hostId: _h, ...status } = msg;
      return { ...state, mcp: { ...state.mcp, [key]: status as McpStatus } };
    }
    case "mcp.loading": {
      const key = mcpKey(msg.host, msg.engine, msg.account);
      const cur = state.mcp[key] ?? { engine: msg.engine, account: msg.account ?? "default" };
      return { ...state, mcp: { ...state.mcp, [key]: { ...cur, loading: true } } };
    }
    case "mcp.auth": {
      const key = mcpAuthKey(msg.hostId ?? msg.host ?? "local", msg.engine, msg.account ?? "default", msg.server);
      if (msg.state === null) {
        const { [key]: _gone, ...rest } = state.mcpAuth;
        return { ...state, mcpAuth: rest };
      }
      const { op: _op, hostId: _h, host: _ho, engine: _e, account: _a, server: _s, ...auth } = msg;
      return { ...state, mcpAuth: { ...state.mcpAuth, [key]: auth as McpAuthState } };
    }
    case "mcp.change": {
      const key = mcpAuthKey(msg.hostId ?? msg.host ?? "local", msg.engine, msg.account ?? "default", msg.name);
      if (msg.state === null) {
        const { [key]: _gone, ...rest } = state.mcpChange;
        return { ...state, mcpChange: rest };
      }
      return { ...state, mcpChange: { ...state.mcpChange, [key]: { state: msg.state, ...(msg.error ? { error: msg.error } : {}) } } };
    }
    case "import.started":
      return { ...state, importError: null };
    case "claude.sessions": {
      const reply = msg as ClaudeSessionList;
      return { ...state, claudeSessions: { ...state.claudeSessions, [reply.hostId ?? "local"]: reply } };
    }
    case "fs.dirs": {
      const reply = msg as DirList;
      return { ...state, dirs: { ...state.dirs, [branchKey(reply.hostId ?? "local", reply.path)]: reply } };
    }
    case "worktree.removed":
      return { ...state, notice: msg.message };
    case "history": {
      const prev = state.threads[msg.sessionId] ?? emptyThread();
      const events = msg.events as AgentEvent[];
      let items: Item[] = [];
      events.forEach((ev, seq) => (items = applyEvent(items, ev, seq)));
      let next = events.length;
      for (const e of prev.early.sort((a, b) => a.seq - b.seq)) {
        if (e.seq !== next) continue;
        items = applyEvent(items, e.event, e.seq);
        next++;
      }
      return { ...state, threads: { ...state.threads, [msg.sessionId]: { next, items, early: [] } } };
    }
    case "event": {
      const thread = state.threads[msg.sessionId] ?? emptyThread();
      const seq = msg.seq as number;
      let updated: Thread;
      if (thread.next < 0) {
        updated = { ...thread, early: [...thread.early, { seq, event: msg.event }] };
      } else if (seq === thread.next) {
        updated = { ...thread, next: seq + 1, items: applyEvent(thread.items, msg.event, seq) };
      } else {
        return state;
      }
      return { ...state, threads: { ...state.threads, [msg.sessionId]: updated } };
    }
    default:
      return state;
  }
}
