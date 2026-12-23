import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { rememberSession } from "./sessionDefaults";
import { returnToComposer } from "./compose";
import { peekKey, peekResult, prPeeks, type PeekResult } from "./prPeek";
import {
  type ConnectorEngine,
  applyEvent,
  type AgentEvent,
  type BranchList,
  type ClaudeSessionList,
  type DirList,
  type EngineStates,
  type LoginState,
  type HostInstallMsg,
  type Changes,
  type Decision,
  type Engine,
  type Host,
  type HostEntry,
  type Item,
  type Models,
  type PrResult,
  type ProcRow,
  type PressureEpisode,
  type KillReply,
  type SessionMeta,
  type Permission,
  type Usage,
  type Attachment,
  type QueueReturned,
  type AccountEntry,
  type Automation,
  type Agent,
  type AgentRequest,
  type McpAuthState,
  type McpStatus,
  type SlackView,
  type SlackConversation,
  type SlackPerson,
  type SlackAppMember,
  type SlackSearchHit,
  type SlackSync,
  type SlackMessage,
  type SlackPage,
  type SlackChannel,
  type DesignAccount,
  type DesignBrief,
} from "./protocol";
import { applyMessage, mateOfSlackRoute, mergePage, pageKey } from "./slackInbox";
import type { Artifact, ArtifactPatch, ArtifactRef, VoiceStatus } from "./protocol";

/** What Settings, Voice changes on a host (`Actions.voiceSettings`). */
export type VoiceChange = { language: string } | { model: string } | { download: string };
import type { WidgetRecord } from "./widget";
import { createNotifier } from "./notify";
import { inMobileApp, type MobileStatus } from "./mobile";
import { base64ToBlob, fileToBase64, Replies, tooLarge } from "./attach";
import { fileError } from "./fileLinks";
import { relocated } from "./agents";
import { mergePages } from "./pressure";

/** Where an upload goes: a host from the new-session page, or the host of a
 *  session from its reply box. Empty means this machine. */
export interface PromptSkill { name: string; description: string }

export type UploadTarget = { host?: string; sessionId?: string };

/** Thumbnails already fetched, as object URLs, by session and attachment.
 *  Kept for the page's life: the bytes never change. */
const thumbs = new Map<string, Promise<string>>();
/** Widgets already fetched, by session and widget id. They never change. */
const widgets = new Map<string, Promise<{ widget?: WidgetRecord; error?: string }>>();

export type Route =
  | { page: "new"; parent?: string }
  | { page: "hosts"; host?: string; tab?: "sessions" | "engines" | "system" }
  | { page: "subscriptions" }
  | { page: "sessions" }
  | { page: "archivedSessions" }
  /** Every agent, as cards. */
  | { page: "agents" }
  /** An agent's one conversation (or, before its first message, the empty one). */
  | { page: "agent"; id: string }
  | { page: "agentSessions"; id: string }
  /** The create/edit form; `id` is `new` for a new agent. */
  | { page: "agentEdit"; id: string }
  | { page: "settings" }
  | { page: "session"; id: string }
  /** A session's pull request as a story next to how it was built. */
  | { page: "review"; id: string }
  | { page: "automations" }
  /** Every engine account's MCP servers (connectors), per host. */
  | { page: "connectors" }
  /** The computer agents share, live. */
  | { page: "computer" }
  /** One of the owner's own Slack conversations. */
  | { page: "slack"; team: string; channel: string; thread?: string; focus?: string; work?: string }
  /** Everything waiting on the owner's answer, across sessions, mates and hosts. */
  | { page: "approvals" }
  /** The create/edit form; `id` is `new` for a new automation. */
  | { page: "automation"; host: string; id: string };

/** The URL hash for a route, so a reload or Back lands on the same screen. */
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
    case "computer":
      return "#/computer";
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
      return { page: "slack", team: decodeURIComponent(k[1]), channel: decodeURIComponent(k[2]), ...(thread ? { thread } : {}), ...(focus ? { focus } : {}), ...(work ? { work } : {}) };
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
  // Switchy's page became the agents; its question box is the host agent's.
  if (hash === "#/agents" || hash === "#/assistant") return { page: "agents" };
  if (hash === "#/automations") return { page: "automations" };
  if (hash === "#/settings") return { page: "settings" };
  if (hash === "#/connectors") return { page: "connectors" };
  if (hash === "#/computer") return { page: "computer" };
  return hash === "#/hosts" ? { page: "hosts" } : { page: "new" };
}

interface Thread {
  /** Next sequence number we expect; -1 until history has loaded. */
  next: number;
  items: Item[];
  /** Events that arrived before the history did. */
  early: { seq: number; event: AgentEvent }[];
}

export interface State {
  mobile: MobileStatus;
  /** Remote hosts' phones: a phone connects to the host it can reach. */
  hostMobile: Record<string, MobileStatus>;
  /** The hub's Slack connection; null until the snapshot. */
  slack: SlackView | null;
  /** The owner's own Slack conversations, newest first. */
  /** His inbox as the page shows it: `slackFrom`'s. */
  slackInbox: SlackConversation[];
  /** How his inbox loads from Slack; null from a yardd that does not say. */
  slackSync: SlackSync | null;
  /** Whose Slack that is: null this yardd's own, else the host it is
   *  connected on (`slackSource`). */
  slackFrom: string | null;
  /** What each side says: this yardd (`local`) and each host. */
  slackSides: Record<string, { inbox: SlackConversation[]; sync: SlackSync | null }>;
  /** Loaded messages, by `pageKey` (a conversation, or a thread). */
  slackPages: Record<string, SlackPage>;
  /** Every agent this yardd lists: its own, then each host's (ids
   *  `<hostId>~<id>`), merged by yardd (agents.rs `shown`). */
  agents: Agent[];
  connected: boolean;
  route: Route;
  /** A session the URL named before it was listed (sessions arrive with the
   *  snapshot, a remote host's later still). Opened when it shows up. */
  restore: string | null;
  sessions: Record<string, SessionMeta>;
  threads: Record<string, Thread>;
  changes: Record<string, Changes>;
  pr: Record<string, PrResult>;
  /** The Processes tab's list per session: the latest `session.procs` reply. */
  procs: Record<string, ProcRow[]>;
  /** Older overload episodes than the host message carries, per host, as
   *  `host.pressure` pages them in (System tab's Show older). */
  pressureOlder: Record<string, { episodes: PressureEpisode[]; more: boolean; loading: boolean }>;
  /** Remote hosts and their connection state. This Mac is not in the list. */
  hosts: HostEntry[];
  /** Per host id; `local` is this machine. */
  models: Record<string, Models>;
  usage: Record<string, Usage>;
  host: Record<string, Host>;
  /** This machine's name from the snapshot, before its first `host` stats sample. */
  localName: string;
  home: Record<string, string>;
  /** Where new sessions start and the folder picker opens, per host. */
  workspace: Record<string, string>;
  /** Engine install and login state per host; missing until asked. */
  engines: Record<string, EngineStates>;
  /** Added accounts per host (Default is implicit). */
  accounts: Record<string, AccountEntry[]>;
  /** Logins in progress, by `loginKey(host, engine, account)`. */
  logins: Record<string, LoginState>;
  /** Hosts whose connection on this socket dropped, until their next snapshot. */
  linkDown: Record<string, boolean>;
  /** Goes up whenever a host's sessions are reloaded, so open threads refetch. */
  hostEpoch: number;
  /** `git.branches` replies, by `branchKey(host, cwd)`. */
  branches: Record<string, BranchList>;
  /** `fs.dirs` replies, by `branchKey(host, path)`. */
  dirs: Record<string, DirList>;
  /** Claude Code sessions that can be imported, per host; missing until asked. */
  claudeSessions: Record<string, ClaudeSessionList>;
  /** Why the last import was refused, shown in the import dialog. */
  importError: string | null;
  /** Each host's own automations, by host id (`local` is this machine). */
  automations: Record<string, Automation[]>;
  /** MCP servers per engine account, by `mcpKey(host, engine, account)`.
   *  `loading` while a listing is on its way. */
  mcp: Record<string, McpStatus & { loading?: boolean }>;
  /** Sign-ins of MCP servers, by `mcpAuthKey(host, engine, account, server)`. */
  mcpAuth: Record<string, McpAuthState>;
  /** Servers being added or removed, by `mcpAuthKey(host, engine, account, name)`. */
  mcpChange: Record<string, { state: "adding" | "removing" | "done" | "failed"; error?: string }>;
  /** `host.install` progress by host id. */
  installs: Record<string, { lines: string[]; running: boolean; ok?: boolean }>;
  error: string | null;
  /** Goes up on every error, including a repeat of the same message. */
  errorCount: number;
  /** A quiet outcome worth showing once, such as a removed worktree. */
  notice: string | null;
}

export type SlackOp = "slack.me.retry" | "slack.allow" | "slack.disallow";
/** An agent's own Slack app, step by step (`SlackSetup`). */
export type SlackAppOp = "slack.grant" | "slack.me.create" | "slack.me.authorize" | "slack.me.files" | "slack.me.userToken" | "slack.me.appToken" | "slack.me.remove" | "slack.app.create" | "slack.app.authorize" | "slack.app.botToken" | "slack.app.appToken" | "slack.app.allow" | "slack.app.disallow" | "slack.app.remove" | "slack.app.icon" | "slack.publicUrl";

type Action =
  | { t: "socket"; connected: boolean }
  | { t: "route"; route: Route }
  | { t: "dismiss" }
  /** A decision on an approval was sent; its card waits for `approval_resolved`. */
  | { t: "deciding"; sessionId: string; requestId: string }
  | { t: "pressureLoading"; host: string }
  | { t: "server"; msg: any };

const emptyThread = (): Thread => ({ next: -1, items: [], early: [] });

export const initial: State = {
  mobile: { configured: false },
  hostMobile: {},
  slack: null,
  slackInbox: [],
  slackSync: null,
  slackFrom: null,
  slackSides: {},
  slackPages: {},
  agents: [],
  connected: false,
  route: { page: "new" },
  restore: null,
  sessions: {},
  threads: {},
  changes: {},
  pr: {},
  procs: {},
  pressureOlder: {},
  hosts: [],
  models: {},
  usage: {},
  host: {},
  localName: "",
  home: {},
  workspace: {},
  engines: {},
  accounts: {},
  logins: {},
  linkDown: {},
  hostEpoch: 0,
  branches: {},
  dirs: {},
  claudeSessions: {},
  importError: null,
  automations: {},
  mcp: {},
  mcpAuth: {},
  mcpChange: {},
  installs: {},
  error: null,
  errorCount: 0,
  notice: null,
};

/** Whose Slack of his the page shows: this yardd's own when it is connected
 *  (null), else the first host's that has one connected. His Slack is
 *  connected once, on one yardd, and every window that reaches it shows it. */
export function slackSource(state: Pick<State, "slack" | "hosts">): string | null {
  if (state.slack?.me?.step === "ready") return null;
  const sides = state.slack?.hosts ?? {};
  const order = state.hosts.map((h) => h.id);
  const ready = Object.keys(sides).filter((id) => sides[id].me?.step === "ready");
  ready.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return ready[0] ?? null;
}

/** His own Slack as the page shows it: this yardd's, or `slackFrom`'s. */
export function slackMe(state: Pick<State, "slack" | "slackFrom">) {
  return (state.slackFrom ? state.slack?.hosts?.[state.slackFrom]?.me : state.slack?.me) ?? null;
}

const NO_CONVERSATIONS: SlackConversation[] = [];

/** After any change: the inbox and its loading are the chosen side's. */
function settleSlack(prev: State, next: State): State {
  if (prev.slack === next.slack && prev.slackSides === next.slackSides && prev.hosts === next.hosts) return next;
  const from = slackSource(next);
  const side = next.slackSides[from ?? "local"];
  const inbox = side?.inbox ?? NO_CONVERSATIONS;
  const sync = side?.sync ?? null;
  if (from === next.slackFrom && inbox === next.slackInbox && sync === next.slackSync) return next;
  // Another side's pages, or a disconnect: what was loaded goes too.
  return { ...next, slackFrom: from, slackInbox: inbox, slackSync: sync, slackPages: from !== next.slackFrom || !inbox.length ? {} : next.slackPages };
}

export function reduce(state: State, action: Action): State {
  return mateDm(settleSlack(state, reduceAction(state, action)));
}

/** A mate's Slack DM is the mate's conversation: opened as a Slack page (a
 *  link, a notification, an old address), it opens the mate. */
function mateDm(state: State): State {
  const mate = mateOfSlackRoute(state.route, state.slackInbox, state.agents, state.slack?.agentApps);
  return mate ? go(state, { page: "agent", id: mate }) : state;
}

function reduceAction(state: State, action: Action): State {
  switch (action.t) {
    case "socket":
      // A reconnect means a new yardd may be on the other end: reload threads.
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
      const items = thread.items.map((it) =>
        it.kind === "approval" && it.requestId === action.requestId ? { ...it, sending: true } : it,
      );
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
    out[id] = held
      ? { ...thread, items: thread.items.map((it) => (it.kind === "approval" && it.sending ? { ...it, sending: false } : it)) }
      : thread;
  }
  return out;
}

/** Opens a route; a session not listed yet waits in `restore`. */
export function go(state: State, route: Route): State {
  if (route.page === "session" && !state.sessions[route.id]) return { ...state, route: { page: "new" }, restore: route.id };
  return { ...state, route: followAgent(state.agents, route), restore: null };
}

/** An agent's page follows the agent when it moved to another host (its id
 *  there carries the host) or its host took it over from this Mac. */
function followAgent(agents: Agent[], route: Route): Route {
  if (route.page !== "agent" && route.page !== "agentEdit") return route;
  const id = relocated(agents, route.id);
  return id && id !== route.id ? { ...route, id } : route;
}

function restored(state: State): State {
  return state.restore && state.sessions[state.restore]
    ? { ...state, route: { page: "session", id: state.restore }, restore: null }
    : state;
}

const EMPTY_MODELS: Models = { claude: [], codex: [] };
const NO_USAGE: Usage = {};
const NO_ACCOUNTS: AccountEntry[] = [];

export const branchKey = (host: string, cwd: string) => `${host}\n${cwd}`;
/** Default's key is the same as before accounts existed. */
export const mcpKey = (host: string, engine: ConnectorEngine, account = "default") => `${host}\n${engine}\n${account}`;
export const mcpAuthKey = (host: string, engine: ConnectorEngine, account: string, server: string) => `${mcpKey(host, engine, account)}\n${server}`;
export const loginKey = (host: string, engine: string, account = "default") =>
  account === "default" ? `${host}\n${engine}` : `${host}\n${engine}\n${account}`;
export const accountsOn = (state: State, host: string): AccountEntry[] => state.accounts[host] ?? NO_ACCOUNTS;

/** Longest group name yardd keeps. */
export const GROUP_NAME_MAX = 60;
/** What yardd stores for a typed group name: trimmed and capped; empty means no group. */
export const cleanGroupName = (name: string) => name.trim().slice(0, GROUP_NAME_MAX);

export interface SidebarLayout {
  pinned: SessionMeta[];
  ungrouped: SessionMeta[];
  groups: { name: string; sessions: SessionMeta[] }[];
  archived: SessionMeta[];
}

/** The sidebar's sections. Pinned and ungrouped keep creation order; each
 *  group is newest activity first, groups sort by name, and a group with no
 *  live member is not listed. Pinned and archived sessions never show in a group. */
export function sidebarLayout(sessions: SessionMeta[]): SidebarLayout {
  const byCreated = [...sessions].sort((a, b) => b.createdAt - a.createdAt);
  const live = byCreated.filter((s) => !s.archived);
  const named = new Map<string, SessionMeta[]>();
  for (const s of live) {
    if (s.pinned || !s.group) continue;
    named.set(s.group, [...(named.get(s.group) ?? []), s]);
  }
  const groups = [...named.entries()]
    .map(([name, list]) => ({ name, sessions: list.sort((a, b) => b.updatedAt - a.updatedAt) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || (a.name < b.name ? -1 : 1));
  return {
    pinned: live.filter((s) => s.pinned),
    ungrouped: live.filter((s) => !s.pinned && !s.group),
    groups,
    archived: byCreated.filter((s) => s.archived),
  };
}

/** The host a session runs on, `local` for this machine. */
export const hostOf = (s: SessionMeta | undefined) => s?.host || "local";
/** A live event can create a thread before its history (it waits in `early`),
 *  so only a thread that has had its history counts as loaded. */
export const historyLoaded = (state: State, id: string): boolean => (state.threads[id]?.next ?? -1) >= 0;
export const modelsOn = (state: State, host: string): Models => state.models[host] ?? EMPTY_MODELS;
export const usageOn = (state: State, host: string): Usage => state.usage[host] ?? NO_USAGE;
export const homeOn = (state: State, host: string): string => state.home[host] ?? "";
/** The local name comes from yardd: "This Mac" on a Mac, the hostname or YARD_HOST_NAME elsewhere.
 *  The snapshot's `hostName` covers the seconds before the first `host` stats sample. */
export const hostName = (state: State, host: string): string =>
  host === "local" ? state.host.local?.name || state.localName || "This Mac" : state.hosts.find((h) => h.id === host)?.name ?? host;
/** An op's error as shown. A host's yardd that predates a feature this window
 *  offers answers "unknown op", which does not say what to do about it. */
export const hostErrorText = (state: State, host: string | undefined, message: string): string =>
  host && host !== "local" && message.startsWith("unknown op")
    ? `${hostName(state, host)} runs an older Crew. Use Update Crew on its card in Hosts, then try again.`
    : message;
/** A remote host's sessions are offline while the hub cannot reach it. */
export const hostOnline = (state: State, host: string): boolean =>
  host === "local"
    ? state.connected
    : state.connected && !state.linkDown[host] && state.hosts.some((h) => h.id === host && h.status === "connected");

/** Probe and transcribe on the same hosts in the same order. A session can
 * still be visible after its host disconnects. */
export function voiceHostOrder(state: State, own: string): string[] {
  return [...new Set([own, "local", ...state.hosts.map((h) => h.id)])].filter((id) => hostOnline(state, id));
}

function without<T>(rec: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !drop(k)));
}

/** Replace one host's sessions, keeping everyone else's. */
function replaceHostSessions(state: State, host: string, list: SessionMeta[]): State {
  const gone = (id: string) => hostOf(state.sessions[id]) === host;
  const sessions = without(state.sessions, gone);
  for (const s of list) sessions[s.id] = s;
  // Events may have been missed while away: drop the threads so they reload from history.
  const threads = without(state.threads, gone);
  // The session we were looking at may be gone after a restart.
  const route =
    state.route.page === "session" && !sessions[state.route.id] ? ({ page: "new" } as Route) : state.route;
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
      // The answer to Try again carries it too; only the broadcast counts.
      const side = (msg.hostId as string | undefined) ?? "local";
      return { ...state, slackSides: { ...state.slackSides, [side]: { inbox: state.slackSides[side]?.inbox ?? NO_CONVERSATIONS, sync: (msg.sync as SlackSync | undefined) ?? null } } };
    }
    case "slack.inbox.loading": {
      const key = pageKey(msg.team, msg.channel, msg.thread);
      const old = state.slackPages[key];
      return { ...state, slackPages: { ...state.slackPages, [key]: { messages: old?.messages ?? [], users: old?.users ?? {}, faces: old?.faces ?? {}, more: old?.more ?? false, loading: true } } };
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
      // Remote sessions stay listed (offline) until their host snapshot comes
      // in, unless their host was removed meanwhile.
      const next = replaceHostSessions({ ...state, hosts }, "local", msg.sessions as SessionMeta[]);
      const sessions = without(next.sessions, (id) => {
        const h = hostOf(next.sessions[id]);
        return h !== "local" && !known.has(h);
      });
      const route =
        next.route.page === "session" && !sessions[next.route.id] ? ({ page: "new" } as Route) : next.route;
      return {
        ...next,
        mobile: msg.mobile ?? { configured: false },
        slack: (msg.slack as SlackView | undefined) ?? null,
        slackSides: { ...next.slackSides, local: { inbox: (msg.slackInbox as SlackConversation[] | undefined) ?? [], sync: (msg.slackSync as SlackSync | undefined) ?? null } },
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
        slackSides: { ...state.slackSides, [id]: { inbox: (msg.slackInbox as SlackConversation[] | undefined) ?? [], sync: (msg.slackSync as SlackSync | undefined) ?? null } },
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
      const route =
        state.route.page === "session" && !sessions[state.route.id] ? ({ page: "new" } as Route) : state.route;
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
      return { ...state, pressureOlder: { ...state.pressureOlder, [id]: { episodes: mergePages(old, (msg.episodes as PressureEpisode[]) ?? []), more: !!msg.more, loading: false } } };
    }
    case "error": {
      // A host on an older Crew has no engine status; its card offers Update.
      if (msg.for === "engines.status" || msg.for === "session.procs") return state;
      // A host on an older Crew keeps no episodes: Show older just stops.
      if (msg.for === "host.pressure") {
        const id = msg.hostId ?? "local";
        return { ...state, pressureOlder: { ...state.pressureOlder, [id]: { episodes: state.pressureOlder[id]?.episodes ?? [], more: false, loading: false } } };
      }
      // The import dialog says why; no banner behind it.
      if (msg.for === "session.import") return { ...state, importError: msg.message };
      // The Connectors page shows it on the host's cards instead of waiting forever.
      if (msg.for === "mcp.add" || msg.for === "mcp.remove") {
        const host = msg.hostId ?? "local";
        // A host that is down shows no cards, and its Add dialog closed with
        // them: the error would be seen nowhere (a removal's, only once the
        // host is back), so the banner says it too.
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
        const error = /unknown op/.test(msg.message ?? "") ? "This host's Crew is older and cannot list connectors. Update it from the Hosts page." : msg.message;
        const mcp = { ...state.mcp };
        const target = typeof msg.engine === "string" ? mcpKey(host, msg.engine, msg.account ?? "default") : null;
        for (const [key, st] of Object.entries(mcp)) {
          if (st.loading && (target ? key === target : key.startsWith(`${host}\n`))) mcp[key] = { ...st, loading: false, error };
        }
        return { ...state, mcp };
      }
      // The refusal names no request, so every waiting card gets its buttons back.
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
      // The first line of a new run starts a fresh log.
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
        engines: { ...state.engines, [msg.hostId ?? "local"]: { ...msg.engines, accounts: msg.accounts ?? {}, github: msg.github, computer: msg.computer } as EngineStates },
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
    // Local: a listing was asked for; the last one stays on screen meanwhile.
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
    // Local: a new import (or a closed dialog) forgets the last refusal.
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
      // A kept branch is the user's to deal with, so the outcome is shown.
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
        return state; // already applied through history
      }
      return { ...state, threads: { ...state.threads, [msg.sessionId]: updated } };
    }
    default:
      return state;
  }
}

/** A file read for the workspace: where yardd found it and its bytes. */
export type FileRead = { name: string; path: string; data: Uint8Array } | { error: string };

export interface Actions {
  /** A message for an agent: into its one conversation, which opens.
   *  Resolves with an error fit to show when yardd refused it. */
  askAgent(agentId: string, text: string, attachments?: string[]): Promise<{ sessionId?: string; error?: string }>;
  /** Create (no `id`) or change an agent; only the fields given change. */
  saveAgent(agent: Partial<Agent>): Promise<{ agent?: Agent; error?: string }>;
  /** Its chats stay, as plain sessions. The built-in agent cannot be deleted. */
  deleteAgent(id: string): Promise<{ error?: string }>;
  /** A window opened the agent's conversation: its call for the owner (`needsYou`) was seen. */
  agentSeen(id: string): void;
  /** New agent: one with a placeholder name, opened at its conversation, where it sets itself up. */
  newAgent(choice: { engine: string; model: string; effort: string }): Promise<{ agent?: Agent; error?: string }>;
  /** The owner's answer to what an agent asked for. */
  answerRequest(id: string, part: keyof AgentRequest, allow: boolean): void;
  /** A step of putting an agent in Slack (`slack.grant`, `slack.app.create`, …); answered with Slack's state or why not. */
  slackAppPeople(agentId: string, cursor: string): Promise<{ people: SlackAppMember[]; nextCursor: string; error?: string }>;
  slackApp(op: SlackAppOp, fields: Record<string, unknown>): Promise<{ slack?: SlackView; error?: string }>;

  go(route: Route): void;
  listSkills(host: string, cwd: string): Promise<PromptSkill[]>;
  dismissError(): void;
  create(input: {
    engine: Engine;
    model: string;
    effort: string;
    serviceTier?: string;
    cwd: string;
    text: string;
    permission?: Permission;
    /** An added account of the engine; its Default when left out. */
    account?: string;
    /** A worktree when the folder is in a repository; otherwise it runs in place. */
    worktree: boolean;
    branch?: string;
    /** Branch or ref the worktree is cut from; the folder's HEAD when left out. */
    base?: string;
    /** A remote host id; this machine when left out. */
    host?: string;
    /** A linked session on the same host. */
    parent?: string;
    /** Ids from `upload` to the same host. */
    attachments?: string[];
  }): void;
  /** Raw send, for the terminal's byte stream. */
  post(msg: object): void;
  /** Terminal messages (`term.*`) skip the reducer and go to listeners. */
  onTerm(listener: (msg: any) => void): () => void;
  send(sessionId: string, text: string, attachments?: string[]): void;
  /** Store a file on the host that will run the prompt. Rejects with a
   *  message fit to show, such as the size limit or an offline host. */
  upload(file: File, target: UploadTarget): Promise<Attachment>;
  /** The words in a stretch of recorded speech, transcribed by the host the
   *  composer is for, or another connected host when that one has no
   *  speech-to-text (`voice.rs`). Rejects with a message fit to show. */
  transcribe(audio: Blob, target: UploadTarget): Promise<string>;
  /** Whether `transcribe` can work for this target: its host, or another
   *  connected one, has speech-to-text (`voice.status`). */
  voiceReady(target: UploadTarget): Promise<boolean>;
  /** Settings, Voice: a host's speech-to-text as `voice.status` has it,
   *  after saving a spoken language or model, or starting a model's
   *  download, when `change` says so. Rejects when the host does not answer. */
  voiceSettings(host: string, change?: VoiceChange): Promise<VoiceStatus>;
  /** An object URL for an attachment of a session, for a thumbnail. */
  attachmentUrl(sessionId: string, attachment: Attachment): Promise<string>;
  /** Read a file a link in the session names, on the session's host. */
  readFile(sessionId: string, path: string): Promise<FileRead>;
  setModel(sessionId: string, model: string, effort: string): void;
  setServiceTier(sessionId: string, serviceTier: string): void;
  /** Change what the engine may do unasked; Claude switches at once, Codex from its next turn. */
  setPermission(sessionId: string, permission: Permission): void;
  /** Child session in the same folder, seeded with a brief. */
  handoff(sessionId: string, engine: Engine, model: string, effort: string, account?: string): void;
  handoffToHost(input: { sessionId: string; host: string; cwd: string; engine: Engine; model: string; effort: string; account: string; base?: string }): Promise<{ error?: string }>;
  linkSession(sessionId: string, parent: string | null): void;
  unlinkHandover(sessionId: string): void;
  interrupt(sessionId: string): void;
  /** Ask for a host's overload episodes older than `before` (the host message
   *  carries only the latest few). */
  loadPressure(host: string, before: number): void;
  /** `answers`: a question's answers, question text to answer. */
  approve(sessionId: string, requestId: string, decision: Decision, answers?: Record<string, string>): void;
  /** The owner connected the service a session asked for, or skipped it: the thread records it and the agent is told. */
  connectorResolve(sessionId: string, requestId: string, service: string, outcome: "connected" | "skipped"): void;
  /** The Claude accounts a design for this session could run on, and the one to suggest (yardd's `design.accounts`). */
  designAccounts(sessionId: string): Promise<{ accounts: DesignAccount[]; suggested: string | null; last: string | null } | { error: string }>;
  /** Start a Claude design sub-session of `sessionId`; `requestId` answers the agent's card. Stays on the asking session. */
  startDesign(sessionId: string, brief: DesignBrief, account: string, requestId?: string, remember?: boolean): Promise<{ sessionId: string } | { error: string }>;
  /** Keep the design in the session: the card closes and the agent is told. */
  declineDesign(sessionId: string, requestId: string): void;
  /** Continue a design out of usage as a new design session on `account`. */
  continueDesign(sessionId: string, account: string): Promise<{ sessionId: string } | { error: string }>;
  /** Pick a design's direction: its session writes the spec, then hands it back. */
  pickDesign(sessionId: string, direction: string, round: number): Promise<{ error?: string }>;
  /** One frame's HTML from a design session: a saved round, or 0 for the frame as drafted now. Agent output: show it only in a sandboxed frame. */
  designFrame(sessionId: string, round: number, name: string): Promise<{ html: string } | { error: string }>;
  loadChanges(sessionId: string): void;
  /** Start a queued session even though the host is under pressure. */
  startNow(sessionId: string): void;
  /** Stops the session and removes it everywhere. Its worktree stays unless
   *  `removeWorktree`, which yardd refuses for a worktree with changes. */
  remove(sessionId: string, removeWorktree?: boolean): void;
  loadBranches(cwd: string, host: string): void;
  /** Subfolders of an absolute path on a host, for the folder picker. */
  listDirs(path: string, host: string): void;
  rename(sessionId: string, title: string): Promise<{ error?: string }>;
  /** Sidebar housekeeping. */
  setPinned(sessionId: string, pinned: boolean): void;
  /** Take back a message queued during a turn: to the reply box, or dropped. */
  unqueue(sessionId: string, id: string, drop?: boolean): void;
  steerQueued(sessionId: string, id: string): void;
  setArchived(sessionId: string, archived: boolean): void;
  /** Put a session in a named group, or take it out with null. */
  setGroup(sessionId: string, group: string | null): void;
  /** A drop in the sidebar: the pin and the group in one update (`dropUpdate`). */
  place(sessionId: string, update: { pinned?: boolean; group?: string | null }): void;
  /** Log an engine in on a host; progress arrives as `login` messages. */
  login(host: string, engine: Engine | "github", account?: string): void;
  /** The code Claude's sign-in page gives back; for OpenCode, an API key or a sign-in code. */
  loginCode(host: string, engine: Engine, code: string, account?: string): void;
  /** OpenCode: the provider and way in picked from those its login offered. */
  loginChoose(host: string, provider: string, method: number, account?: string): void;
  /** Ask a host for its Claude Code sessions (`claude.sessions`). */
  listClaudeSessions(host: string): void;
  /** Import one as a session there; `created` opens it. */
  importClaudeSession(host: string, claudeSessionId: string): void;
  clearImportError(): void;
  loginCancel(host: string, engine: Engine | "github", account?: string): void;
  /** An extra login for an engine on a host, with its own config folder there. */
  addAccount(host: string, engine: Engine, name: string): void;
  /** Deletes the account's folder and login; refused while a session uses it. */
  removeAccount(host: string, id: string): void;
  refreshUsage(host: string, engine: Engine, account: string): Promise<{ error?: string }>;
  /** Spend one of an account's limit resets (`id`, or Codex's next one). */
  resetUsage(host: string, engine: Engine, account: string, id: string | null): Promise<{ outcome?: string; error?: string }>;
  loadPr(sessionId: string): void;
  /** Everything the review page shows (`pr.review`), or why it could not. */
  loadReview(sessionId: string): Promise<{ review?: import("./protocol").ReviewData; error?: string }>;
  /** Has a small model write the PR's story; resolves when it is saved. */
  writeStory(sessionId: string): Promise<{ story?: import("./protocol").ReviewStory; error?: string }>;
  /** `gh pr merge` / `gh pr review --approve` in the session's folder. */
  mergePr(sessionId: string, number: number, method: "squash" | "merge" | "rebase"): Promise<{ ok?: boolean; error?: string }>;
  approvePr(sessionId: string, number: number): Promise<{ ok?: boolean; error?: string }>;
  createdPrs(sessionId: string): Promise<string[] | { error: string }>;
  loadProcs(sessionId: string): void;
  /** Signal one of the session's processes (`session.kill`); with `tree`, it
   *  and everything below it. Resolves with yardd's verdict, or `error` (with
   *  the `hostId` of a remote that refused the op) for `hostErrorText`. */
  killProc(sessionId: string, pid: number, start: number | undefined, signal: "term" | "kill", tree: boolean): Promise<KillReply | { error: string; hostId?: string }>;
  /** A PR link's hover card, through the session's host; cached per host and URL. */
  peekPr(sessionId: string, url: string): Promise<PeekResult>;
  addHost(input: { name: string; kind: "ssh" | "direct"; destination?: string; remotePort?: number; url?: string }): void;
  removeHost(hostId: string): void;
  /** Install or update yardd on an SSH host from the release, over SSH. */
  installHost(hostId: string): void;
  /** Create (no `id`) or change an automation on a host; only the fields given change.
   *  Resolves with the saved automation, or an error fit to show. */
  saveAutomation(host: string, automation: Partial<Automation>): Promise<{ automation?: Automation; error?: string }>;
  deleteAutomation(host: string, id: string): void;
  /** Run now: starts a run whatever the skip rules say. Resolves with what happened. */
  runAutomation(host: string, id: string): Promise<{ outcome?: string; sessionId?: string; reason?: string; error?: string }>;
  /** List an engine account's MCP servers on a host; answers as `mcp`. */
  mcpStatus(host: string, engine: ConnectorEngine, account?: string): void;
  /** Start signing a server in; progress arrives as `mcp.auth`. */
  mcpAuth(host: string, engine: ConnectorEngine, account: string, server: string): void;
  /** The address the browser ended on after a sign-in, for a host it cannot reach. */
  mcpCallback(host: string, engine: ConnectorEngine, account: string, server: string, url: string): void;
  mcpReconnect(host: string, engine: ConnectorEngine, account: string, server: string): void;
  /** Add a remote MCP server to an account's own config; progress as `mcp.change`. */
  mcpAdd(host: string, engine: ConnectorEngine, account: string, name: string, url: string): void;
  /** Take a server out of an account's own config. */
  mcpRemove(host: string, engine: ConnectorEngine, account: string, server: string): void;
  mcpChangeClear(host: string, engine: ConnectorEngine, account: string, name: string): void;
  /** Forget a finished or abandoned sign-in on this page. */
  mcpAuthClear(host: string, engine: ConnectorEngine, account: string, server: string): void;
  /** Slack on the hub: `slack.allow`, `slack.me.retry`, ...; answers as `slack`. */
  slack(op: SlackOp, fields?: Record<string, unknown>): void;
  /** The owner's own Slack: a conversation's newest page, an older one
   *  (`before`), or a thread (`thread`); answered as `slack.inbox.messages`. */
  slackLoad(team: string, channel: string, opts?: { before?: string; thread?: string }): void;
  /** His read mark, here and in Slack. */
  slackRead(team: string, channel: string, ts: string): void;
  /** A message as him (in a thread with `thread`); the error, if Slack refused it.
   *  `mentions`: agents he called by `@handle`, made real mentions of their apps. */
  slackSend(team: string, channel: string, text: string, thread?: string, mentions?: string[], people?: string[]): Promise<{ error?: string }>;
  /** A file of a message, fetched by yardd as him: an object URL to draw or
   *  save it (kept, so asked for once), or why not. `thumb`: the smaller picture. */
  slackFile(team: string, channel: string, ts: string, id: string, thumb: boolean): Promise<{ url?: string; mime?: string; error?: string }>;
  /** Files shared as him, with what he wrote as their comment. */
  slackUpload(team: string, channel: string, files: File[], text: string, thread?: string, mentions?: string[], people?: string[]): Promise<{ error?: string }>;
  /** His star on a conversation, on or off. */
  slackFavorite(team: string, channel: string, on: boolean): void;
  slackMute(team: string, channel: string, on: boolean, ifUnset?: boolean): void;
  /** The people of his workspace, to mention. */
  slackPeople(): Promise<SlackPerson[]>;
  /** Slack members' names by id, as yardd knows them: an agent's answer
   *  mentions one as `<@U0123>`, and the thread reads it as the person's
   *  name. Unknown ids are left out (never answered with an id). */
  slackNames(ids: string[], agentId?: string): Promise<Record<string, string>>;
  slackSearch(query: string): Promise<SlackSearchHit[]>;
  slackOpenThread(team: string, channel: string): Promise<{ error?: string }>;
  /** The first import's dialog was closed (in every window). */
  slackSyncSeen(): void;
  /** Load his inbox from Slack again, now. */
  slackSyncRetry(): void;
  /** His reaction on a message, on or off. */
  slackReact(team: string, channel: string, ts: string, name: string, add: boolean): Promise<{ error?: string }>;
  /** The channels he is in, and which are imported. */
  slackChannels(): Promise<{ channels?: SlackChannel[]; error?: string }>;
  /** A channel into his inbox (60 days, then live), or out of it. */
  slackImport(channel: string, on: boolean): Promise<{ error?: string }>;
  /** Channels he joins from now on: imported by themselves, or not. */
  slackAutoImport(on: boolean): Promise<{ error?: string }>;
  openMermaid(sessionId: string, path: string): Promise<{ id?: string; error?: string }>;
  openMarkdown(sessionId: string, path: string): Promise<string | undefined>;
  readMarkdown(sessionId: string, path: string): Promise<{ text: string } | { error: string }>;
  saveMarkdown(sessionId: string, path: string, base: string, text: string): Promise<{ error?: string }>;
  mermaidBoard(reference: ArtifactRef, graph: { nodes: { id: string; label: string }[]; edges: { id: string; from: string; to: string; label?: string; style?: "solid" | "dashed" }[] }): Promise<{ id?: string; error?: string }>;
  loadArtifact(sessionId: string, id: string, version?: { revision?: number; turn?: number }): Promise<{ artifact?: Artifact; error?: string }>;
  editArtifact(reference: ArtifactRef, patch: ArtifactPatch, options?: { change?: string; sendNow?: boolean }): Promise<{ error?: string }>;
  /** A tool call's widget: its HTML, CSP, input and result. */
  widget(sessionId: string, id: string): Promise<{ widget?: WidgetRecord; error?: string }>;
  /** A call a widget makes to its own server. */
  widgetCall(sessionId: string, id: string, tool: string, args: Record<string, unknown>, allowNotionEmbed?: boolean): Promise<{ result?: unknown; error?: string }>;
}

/** The host's screen, from where the app's own socket is. */
export const screenUrl = (control: boolean) => socketUrl().replace(/\/ws$/, `/computer/screen${control ? "?control=true" : ""}`);

function socketUrl(): string {
  const override = (import.meta as any).env?.VITE_YARD_WS as string | undefined;
  if (override) return override;
  // Behind a TLS reverse proxy (the container image) the page is https, and
  // the browser refuses a plain ws:// socket from it.
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}

const onHost = (host: string, msg: object) => (host === "local" ? msg : { ...msg, host });

export function useYard(): { state: State; actions: Actions; navigation: { back: boolean; forward: boolean } } {
  const [state, dispatch] = useReducer(reduce, initial, (s) => go(s, parseHash(location.hash)));
  const socket = useRef<WebSocket | null>(null);
  const opened = useRef(new Set<string>());
  const termListeners = useRef(new Set<(msg: any) => void>());
  const replies = useRef(new Replies());
  const routeRef = useRef(state.route);
  routeRef.current = state.route;
  const sessionsRef = useRef(state.sessions);
  sessionsRef.current = state.sessions;
  const agentsRef = useRef(state.agents);
  agentsRef.current = state.agents;
  const stateRef = useRef(state);
  stateRef.current = state;
  const notifier = useRef<((msg: any) => void) | null>(null);
  notifier.current ??= createNotifier({
    openSessionId: () => {
      const route = routeRef.current;
      if (route.page === "session") return route.id;
      // An agent's page shows its conversation.
      return route.page === "agent" ? (agentsRef.current.find((a) => a.id === route.id)?.chat ?? null) : null;
    },
    open: (id) => {
      const session = sessionsRef.current[id];
      if (!session) return;
      // A banner about an agent's turn opens the agent's conversation.
      const agent = session.agent && (!session.host || session.host === "local") ? agentsRef.current.find((a) => a.id === session.agent) : undefined;
      dispatch({ t: "route", route: agent ? { page: "agent", id: agent.id } : { page: "session", id } });
    },
  });

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const ws = new WebSocket(socketUrl());
      socket.current = ws;
      ws.onopen = () => {
        opened.current.clear();
        dispatch({ t: "socket", connected: true });
      };
      ws.onmessage = (e) => {
        let msg: any;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return; // ignore malformed frames
        }
        // Upload and thumbnail replies go to whoever asked, not the reducer.
        if (msg.op === "snapshot" && inMobileApp()) {
          if (msg.mobile) ws.send(JSON.stringify({ op: "mobile.connected" }));
          (window as any).CrewMobile.connected();
        }
        if (replies.current.take(msg)) return;
        notifier.current!(msg);
        if (msg.op === "error" && msg.sessionId && (msg.for === "term.open" || msg.for === "term.new")) {
          termListeners.current.forEach((listener) => listener({ ...msg, op: "term.error" }));
        } else if (typeof msg.op === "string" && msg.op.startsWith("term.")) {
          termListeners.current.forEach((listener) => listener(msg));
        } else if (msg.op === "queue.returned") {
          // Stop or Edit gave queued text back: it goes to the reply box.
          const back = msg as QueueReturned;
          if (back.text || back.attachments?.length) returnToComposer(back.sessionId, back.text ?? "", back.attachments);
        } else {
          dispatch({ t: "server", msg });
        }
      };
      ws.onclose = () => {
        replies.current.failAll("The connection to yardd dropped. Try again.");
        dispatch({ t: "socket", connected: false });
        if (!stopped) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    // iOS can suspend a socket without delivering Close until much later.
    const resume = () => {
      clearTimeout(retry);
      const ws = socket.current;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      replies.current.failAll("Reconnecting to yardd.");
      dispatch({ t: "socket", connected: false });
      connect();
    };
    window.addEventListener("yard:resume", resume);
    return () => {
      stopped = true;
      window.removeEventListener("yard:resume", resume);
      clearTimeout(retry);
      socket.current?.close();
    };
  }, []);

  const post = (msg: object) => {
    const ws = socket.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  // His Slack inbox's ops go to the yardd it is connected on.
  const slackFrom = useRef<string | null>(null);
  slackFrom.current = state.slackFrom;
  const inboxOp = <T extends object>(msg: T) => (slackFrom.current ? { ...msg, host: slackFrom.current } : msg);
  // Files fetched for the Slack page, by where they are from.
  const slackFiles = useRef(new Map<string, Promise<{ url?: string; mime?: string; error?: string }>>());

  /** Send an op with a fresh `ref` and wait for the reply that carries it. */
  const ask = async (msg: object, timeoutMs: number): Promise<any> => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return { error: "Not connected to yardd." };
    const ref = replies.current.ref();
    const reply = replies.current.wait(ref, timeoutMs);
    ws.send(JSON.stringify({ ...msg, ref }));
    return reply;
  };

  const upload = async (file: File, target: UploadTarget): Promise<Attachment> => {
    const big = tooLarge(file.size);
    if (big) throw new Error(big);
    const data = await fileToBase64(file);
    // A slow link to a remote host can take a while for 10 MB.
    const reply = await ask({ op: "attach.put", name: file.name, mime: file.type, data, ...target }, 5 * 60_000);
    if (reply.error || !reply.attachment) throw new Error(reply.error ?? "The upload failed.");
    return reply.attachment as Attachment;
  };

  // Which hosts can transcribe. A yes is kept for a minute; a no (or no
  // answer yet, as before the socket opens) only briefly, so it is asked again.
  const voiceHosts = useRef(new Map<string, { at: number; ok: Promise<boolean> }>());
  const hostVoice = (host: string): Promise<boolean> => {
    const known = voiceHosts.current.get(host);
    if (known && Date.now() - known.at < 60_000) return known.ok;
    const where = host === "local" ? {} : { host };
    const ok = ask({ op: "voice.status", ...where }, 15_000).then((reply) => !!reply?.voice?.available, () => false);
    const entry = { at: Date.now(), ok };
    voiceHosts.current.set(host, entry);
    void ok.then((yes) => {
      if (!yes) entry.at = Date.now() - 59_500;
    });
    return ok;
  };
  const voiceReady = async (target: UploadTarget): Promise<boolean> => {
    const now = stateRef.current;
    const own = target.sessionId ? hostOf(sessionsRef.current[target.sessionId]) : (target.host ?? "local");
    for (const host of voiceHostOrder(now, own)) {
      if (await hostVoice(host)) return true;
    }
    return false;
  };

  const voiceSettings = async (host: string, change?: VoiceChange): Promise<VoiceStatus> => {
    const where = host === "local" ? {} : { host };
    const op = !change ? { op: "voice.status" }
      : "download" in change ? { op: "voice.model.get", model: change.download }
      : { op: "voice.configure", ...change };
    const reply = await ask({ ...op, ...where }, 15_000);
    if (!reply?.voice) throw new Error(reply?.error ?? "The host did not answer.");
    // A model fetched or chosen may make a host able to transcribe.
    if (change) voiceHosts.current.delete(host);
    return reply as VoiceStatus;
  };

  const transcribe = async (audio: Blob, target: UploadTarget): Promise<string> => {
    const data = await fileToBase64(audio);
    const now = stateRef.current;
    const own = target.sessionId ? hostOf(sessionsRef.current[target.sessionId]) : (target.host ?? "local");
    let last = "Voice input is not available on this host.";
    for (const host of voiceHostOrder(now, own)) {
      // Name the host we probed. Older hubs handle session-only recordings
      // locally, even when the session belongs to a remote transcriber.
      if (!(await hostVoice(host))) continue;
      const reply = await ask({ op: "voice.transcribe", data, mime: audio.type, host }, 2 * 60_000);
      if (!reply.error) return String(reply.text ?? "");
      last = String(reply.error);
      if (reply.code !== "no-transcriber") break;
      voiceHosts.current.delete(host);
    }
    throw new Error(last);
  };

  const attachmentUrl = (sessionId: string, a: Attachment): Promise<string> => {
    const key = `${sessionId}\n${a.id}`;
    let url = thumbs.get(key);
    if (!url) {
      url = ask({ op: "attach.get", sessionId, id: a.id }, 2 * 60_000).then((reply) => {
        if (reply.error || typeof reply.data !== "string") throw new Error(reply.error ?? "No data.");
        return URL.createObjectURL(base64ToBlob(reply.data, reply.mime || a.mime));
      });
      // A failure (host offline) may succeed later, so it is not kept.
      url.catch(() => thumbs.delete(key));
      thumbs.set(key, url);
    }
    return url;
  };

  const readFile = async (sessionId: string, path: string): Promise<FileRead> => {
    const reply = await ask({ op: "file.get", sessionId, path }, 2 * 60_000);
    if (reply.error || typeof reply.data !== "string") return { error: fileError(reply) };
    const blob = base64ToBlob(reply.data, "application/octet-stream");
    return {
      name: typeof reply.name === "string" && reply.name ? reply.name : "file",
      path: typeof reply.path === "string" ? reply.path : path,
      data: new Uint8Array(await blob.arrayBuffer()),
    };
  };

  // Load a session's history the first time it is shown on this connection.
  // A host snapshot drops that host's threads, so reload whatever is gone.
  // An agent's page shows its conversation.
  const agentChat = state.route.page === "agent" ? (state.agents.find((a) => a.id === (state.route as { id: string }).id)?.chat ?? null) : null;
  const slackWork = state.route.page === "slack" ? state.route.work : undefined;
  const routeId = state.route.page === "session" || state.route.page === "review" ? state.route.id : slackWork && state.sessions[slackWork] ? slackWork : agentChat && state.sessions[agentChat] ? agentChat : null;
  const routeHost = routeId ? hostOf(state.sessions[routeId]) : "local";
  const online = routeId ? hostOnline(state, routeHost) : false;
  const loaded = routeId ? historyLoaded(state, routeId) : false;
  useEffect(() => {
    if (routeId && !loaded) opened.current.delete(routeId);
    if (!routeId || !online || opened.current.has(routeId)) return;
    opened.current.add(routeId);
    post({ op: "session.open", sessionId: routeId });
    post({ op: "changes.get", sessionId: routeId });
  }, [routeId, online, state.hostEpoch]);

  // Track only this app's entries so Back never leaves the app. The latest
  // index survives reloads, including a reload while looking at an older entry.
  const [nav, setNav] = useState<{ key: string; index: number }>(() => history.state?.yard ?? { key: crypto.randomUUID?.() ?? String(Date.now()), index: 0 });
  const tipKey = `yard.history.${nav.key}`;
  const [tip, setTip] = useState(() => Math.max(nav.index, Number(sessionStorage.getItem(tipKey)) || 0));
  const hash = routeHash(state.route);
  useEffect(() => {
    if (state.restore) return;
    if (location.hash === hash) {
      if (!history.state?.yard) history.replaceState({ yard: nav }, "", hash);
      return;
    }
    const shown = parseHash(location.hash);
    // A mate's Slack DM shown as the mate replaces its address, so Back does
    // not land on it again.
    const stale = !location.hash || (shown.page === "session" && !state.sessions[shown.id]) || !!mateOfSlackRoute(shown, state.slackInbox, state.agents, state.slack?.agentApps);
    if (stale) {
      history.replaceState({ yard: nav }, "", hash);
    } else {
      const next = { ...nav, index: nav.index + 1 };
      history.pushState({ yard: next }, "", hash);
      sessionStorage.setItem(tipKey, String(next.index));
      setNav(next);
      setTip(next.index);
    }
  }, [hash, state.restore]);
  useEffect(() => {
    const navigate = () => {
      const entry = history.state?.yard;
      if (entry?.key === nav.key) {
        setNav(entry);
      } else {
        const next = { key: crypto.randomUUID?.() ?? String(Date.now()), index: 0 };
        history.replaceState({ yard: next }, "", location.href);
        setNav(next);
        setTip(0);
      }
      dispatch({ t: "route", route: parseHash(location.hash) });
    };
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [nav.key]);

  // Ask each reachable host whether its engines are logged in, once per snapshot.
  const unknownEngines = state.connected
    ? ["local", ...state.hosts.map((h) => h.id)].filter((h) => hostOnline(state, h) && state.host[h] && !state.engines[h]).join(" ")
    : "";
  useEffect(() => {
    for (const h of unknownEngines.split(" ").filter(Boolean)) post(onHost(h, { op: "engines.status" }));
  }, [unknownEngines]);

  const saveAutomation = async (host: string, automation: Partial<Automation>) => {
    const reply = await ask(onHost(host, { op: "automation.save", automation }), 30_000);
    return reply.error || !reply.automation ? { error: reply.error ?? "The automation was not saved." } : { automation: reply.automation as Automation };
  };
  const killProc = async (sessionId: string, pid: number, start: number | undefined, signal: "term" | "kill", tree: boolean) => {
    // yardd waits up to 3 s to see whether the process ended.
    const reply = await ask({ op: "session.kill", sessionId, pid, start, signal, tree }, 30_000);
    return reply.error ? { error: reply.error as string, hostId: reply.hostId as string | undefined } : (reply as KillReply);
  };
  const runAutomation = async (host: string, id: string) => {
    // A run cuts a worktree and may run its setup first.
    const reply = await ask(onHost(host, { op: "automation.run", id, force: true }), 5 * 60_000);
    return reply.error ? { error: reply.error as string } : { outcome: reply.outcome, sessionId: reply.sessionId, reason: reply.reason };
  };

  const actions = useMemo<Actions>(
    () => ({
      askAgent: async (agentId, text, attachments) => {
        // Answered as soon as the conversation is known; the turn goes on after.
        const reply = await ask({ op: "agent.ask", agentId, text, attachments }, 60_000);
        if (reply.op !== "created" || typeof reply.sessionId !== "string") return { error: reply.error ?? "The message was not sent." };
        dispatch({ t: "route", route: { page: "agent", id: agentId } });
        return { sessionId: reply.sessionId };
      },
      saveAgent: async (agent) => {
        const reply = await ask({ op: "agent.save", agent }, 30_000);
        return reply.error || !reply.agent ? { error: reply.error ?? "The agent was not saved." } : { agent: reply.agent as Agent };
      },
      deleteAgent: async (id) => {
        // A conversation on an offline host keeps the agent; the form says so.
        const reply = await ask({ op: "agent.delete", id }, 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      agentSeen: (id) => post({ op: "agent.seen", agentId: id }),
      newAgent: async (choice) => {
        const reply = await ask({ op: "agent.new", ...choice }, 30_000);
        if (reply.error || !reply.agent) return { error: reply.error ?? "No agent was made." };
        dispatch({ t: "route", route: { page: "agent", id: reply.agent.id } });
        return { agent: reply.agent as Agent };
      },
      answerRequest: (id, part, allow) => post({ op: "agent.request", id, part, allow }),
      slackAppPeople: (agentId, cursor) => ask({ op: "slack.app.people", agentId, cursor }, 60_000),
      slackApp: async (op, fields) => {
        // Slack's own calls take a few seconds each; making an app several.
        const reply = await ask({ ...fields, op }, 60_000);
        return reply.error ? { error: reply.error as string } : { slack: reply.slack as SlackView };
      },
      go: (route) => dispatch({ t: "route", route }),
      listSkills: async (host, cwd) => {
        const reply = await ask(onHost(host, { op: "skills.list", cwd }), 10_000);
        return Array.isArray(reply.skills) ? reply.skills as PromptSkill[] : [];
      },
      dismissError: () => dispatch({ t: "dismiss" }),
      create: (input) => post({ op: "session.create", ...input }),
      post,
      onTerm: (listener) => {
        termListeners.current.add(listener);
        return () => termListeners.current.delete(listener);
      },
      send: (sessionId, text, attachments) => {
        const session = sessionsRef.current[sessionId];
        if (session) rememberSession(session);
        post(attachments?.length ? { op: "session.send", sessionId, text, attachments } : { op: "session.send", sessionId, text });
      },
      upload,
      transcribe,
      voiceReady,
      voiceSettings,
      attachmentUrl,
      readFile,
      setModel: (sessionId, model, effort) => {
        const session = sessionsRef.current[sessionId];
        if (session) rememberSession({ ...session, model, effort });
        post({ op: "session.setModel", sessionId, model, effort });
      },
      setServiceTier: (sessionId, serviceTier) => post({ op: "session.setServiceTier", sessionId, serviceTier }),
      setPermission: (sessionId, permission) => post({ op: "session.setPermission", sessionId, permission }),
      handoff: (sessionId, engine, model, effort, account) => post({ op: "session.handoff", sessionId, engine, model, effort, account }),
      handoffToHost: async ({ sessionId, host, cwd, base, ...model }) => {
        const reply = await ask({ op: "session.handoff", sourceSessionId: sessionId, destination: { host, cwd, base }, ...model }, 6 * 60_000);
        if (reply.op !== "created" || typeof reply.sessionId !== "string") {
          const error = reply.error ?? "Could not confirm the handover. Check the destination before trying again.";
          return { error: /unknown op|missing `engine`|missing `sessionId`/.test(error) ? "Update Crew on both hosts to hand over between them." : error };
        }
        dispatch({ t: "server", msg: reply });
        return {};
      },
      linkSession: (sessionId, parent) => post({ op: "session.link", sessionId, parent }),
      unlinkHandover: (sessionId) => post({ op: "session.link", sessionId, parent: null, unlinkHandover: true }),
      interrupt: (sessionId) => post({ op: "session.interrupt", sessionId }),
      loadPressure: (host, before) => {
        dispatch({ t: "pressureLoading", host });
        post({ op: "host.pressure", host, before });
      },
      connectorResolve: (sessionId, requestId, service, outcome) => post({ op: "connector.resolve", sessionId, requestId, service, outcome }),
      designAccounts: async (sessionId) => {
        const reply = await ask({ op: "design.accounts", sessionId }, 30_000);
        if (reply.error || !Array.isArray(reply.accounts)) return { error: reply.error ?? "The accounts did not load." };
        return { accounts: reply.accounts as DesignAccount[], suggested: reply.suggested ?? null, last: reply.last ?? null };
      },
      startDesign: async (sessionId, brief, account, requestId, remember = true) => {
        // Answered once the session exists; its first turn goes on after.
        const reply = await ask({ op: "design.start", sessionId, account, remember, ...brief, ...(requestId ? { requestId } : {}) }, 120_000);
        return reply.op === "created" && typeof reply.sessionId === "string" ? { sessionId: reply.sessionId } : { error: reply.error ?? "The design did not start." };
      },
      declineDesign: (sessionId, requestId) => post({ op: "design.decline", sessionId, requestId }),
      continueDesign: async (sessionId, account) => {
        const reply = await ask({ op: "design.continue", sessionId, account }, 120_000);
        return reply.op === "created" && typeof reply.sessionId === "string" ? { sessionId: reply.sessionId } : { error: reply.error ?? "The design did not continue." };
      },
      pickDesign: async (sessionId, direction, round) => {
        const reply = await ask({ op: "design.pick", sessionId, direction, round }, 30_000);
        return reply.op === "design.picked" ? {} : { error: reply.error ?? "The pick did not go through." };
      },
      designFrame: async (sessionId, round, name) => {
        const reply = await ask({ op: "design.frame", sessionId, round, name }, 30_000);
        return typeof reply.html === "string" ? { html: reply.html } : { error: reply.error ?? "The frame did not load." };
      },
      approve: (sessionId, requestId, decision, answers) => {
        // Until yardd resolves it, a second click (a double click) would send a second decision.
        dispatch({ t: "deciding", sessionId, requestId });
        post(answers ? { op: "session.approve", sessionId, requestId, decision, answers } : { op: "session.approve", sessionId, requestId, decision });
      },
      loadChanges: (sessionId) => post({ op: "changes.get", sessionId }),
      startNow: (sessionId) => post({ op: "session.startNow", sessionId }),
      remove: (sessionId, removeWorktree) =>
        post(removeWorktree ? { op: "session.delete", sessionId, removeWorktree: true } : { op: "session.delete", sessionId }),
      loadBranches: (cwd, host) =>
        post(host === "local" ? { op: "git.branches", cwd } : { op: "git.branches", cwd, host }),
      listDirs: (path, host) => post(host === "local" ? { op: "fs.dirs", path } : { op: "fs.dirs", path, host }),
      refreshUsage: async (host, engine, account) => {
        const reply = await ask(onHost(host, { op: "usage.refresh", engine, account }), 65_000);
        return reply.error ? { error: String(reply.error) } : {};
      },
      // Claude's reset first refreshes the login and reads the limits again after.
      resetUsage: async (host, engine, account, id) => {
        const reply = await ask(onHost(host, id ? { op: "usage.reset", engine, account, id } : { op: "usage.reset", engine, account }), 150_000);
        return reply.error ? { error: String(reply.error) } : { outcome: typeof reply.outcome === "string" ? reply.outcome : undefined };
      },
      loadPr: (sessionId) => post({ op: "pr.get", sessionId, linkOnly: true }),
      // Two gh calls plus a diff; a remote host adds its round trip.
      loadReview: (sessionId) => ask({ op: "pr.review", sessionId }, 90_000).then((r) => (r.review ? { review: r.review } : { error: String(r.error ?? "The pull request could not be read.") })),
      writeStory: (sessionId) => ask({ op: "pr.story", sessionId }, 300_000).then((r) => (r.story ? { story: r.story } : { error: String(r.error ?? "The story could not be written.") })),
      mergePr: (sessionId, number, method) => ask({ op: "pr.merge", sessionId, number, method }, 60_000).then((r) => (r.ok ? { ok: true } : { error: String(r.error ?? "The merge failed.") })),
      approvePr: (sessionId, number) => ask({ op: "pr.approve", sessionId, number }, 60_000).then((r) => (r.ok ? { ok: true } : { error: String(r.error ?? "The approval failed.") })),
      createdPrs: async (sessionId) => {
        const reply = await ask({ op: "pr.created", sessionId }, 10_000);
        return Array.isArray(reply.links) ? reply.links : { error: reply.error ?? "Pull requests could not be read." };
      },
      loadProcs: (sessionId) => post({ op: "session.procs", sessionId }),
      killProc,
      // gh gives up after 30 s; a remote host adds its own round trip.
      peekPr: (sessionId, url) => prPeeks.get(peekKey(sessionId, url), () => ask({ op: "pr.peek", sessionId, url }, 40_000).then(peekResult)),
      addHost: (input) => post({ op: "host.add", ...input }),
      removeHost: (hostId) => post({ op: "host.remove", hostId }),
      installHost: (hostId) => post({ op: "host.install", hostId }),
      saveAutomation,
      runAutomation,
      deleteAutomation: (host, id) => post(onHost(host, { op: "automation.delete", id })),
      rename: async (sessionId, title) => {
        const reply = await ask({ op: "session.rename", sessionId, title }, 10_000);
        return reply.op === "session.renamed" ? {} : { error: reply.error ?? "Couldn’t rename the session." };
      },
      setPinned: (sessionId, pinned) => post({ op: "session.update", sessionId, pinned }),
      unqueue: (sessionId, id, drop) => post(drop ? { op: "session.unqueue", sessionId, id, drop: true } : { op: "session.unqueue", sessionId, id }),
      steerQueued: (sessionId, id) => post({ op: "session.steer", sessionId, id }),
      setArchived: (sessionId, archived) => post({ op: "session.update", sessionId, archived }),
      setGroup: (sessionId, group) => post({ op: "session.update", sessionId, group }),
      place: (sessionId, update) => post({ op: "session.update", sessionId, ...update }),
      login: (host, engine, account) => post(onHost(host, { op: "login.start", engine, account })),
      loginCode: (host, engine, code, account) => post(onHost(host, { op: "login.code", engine, code, account })),
      loginChoose: (host, provider, method, account) => post(onHost(host, { op: "login.choose", engine: "opencode", provider, method, account })),
      listClaudeSessions: (host) => post(onHost(host, { op: "claude.sessions" })),
      importClaudeSession: (host, claudeSessionId) => {
        dispatch({ t: "server", msg: { op: "import.started" } });
        post(onHost(host, { op: "session.import", claudeSessionId }));
      },
      clearImportError: () => dispatch({ t: "server", msg: { op: "import.started" } }),
      loginCancel: (host, engine, account) => post(onHost(host, { op: "login.cancel", engine, account })),
      addAccount: (host, engine, name) => post(onHost(host, { op: "account.add", engine, name })),
      removeAccount: (host, id) => post(onHost(host, { op: "account.remove", id })),
      mcpStatus: (host, engine, account = "default") => {
        dispatch({ t: "server", msg: { op: "mcp.loading", host, engine, account } });
        post(onHost(host, { op: "mcp.status", engine, account }));
      },
      mcpAuth: (host, engine, account, server) => {
        dispatch({ t: "server", msg: { op: "mcp.auth", host, engine, account, server, state: "starting" } });
        post(onHost(host, { op: "mcp.auth", engine, account, server }));
      },
      mcpCallback: (host, engine, account, server, url) => {
        dispatch({ t: "server", msg: { op: "mcp.auth", host, engine, account, server, state: "sending" } });
        post(onHost(host, { op: "mcp.callback", engine, account, server, url }));
      },
      mcpReconnect: (host, engine, account, server) => {
        dispatch({ t: "server", msg: { op: "mcp.loading", host, engine, account } });
        post(onHost(host, { op: "mcp.reconnect", engine, account, server }));
      },
      mcpAdd: (host, engine, account, name, url) => {
        dispatch({ t: "server", msg: { op: "mcp.change", host, engine, account, name, state: "adding" } });
        post(onHost(host, { op: "mcp.add", engine, account, name, url }));
      },
      mcpRemove: (host, engine, account, server) => {
        dispatch({ t: "server", msg: { op: "mcp.change", host, engine, account, name: server, state: "removing" } });
        post(onHost(host, { op: "mcp.remove", engine, account, server }));
      },
      mcpChangeClear: (host, engine, account, name) => dispatch({ t: "server", msg: { op: "mcp.change", host, engine, account, name, state: null } }),
      mcpAuthClear: (host, engine, account, server) => dispatch({ t: "server", msg: { op: "mcp.auth", host, engine, account, server, state: null } }),
      slack: (op, fields = {}) => post({ ...fields, op }),
      slackLoad: (team, channel, opts = {}) => {
        dispatch({ t: "server", msg: { op: "slack.inbox.loading", team, channel, thread: opts.thread } });
        post(inboxOp({ op: "slack.inbox.messages", team, channel, ...(opts.before ? { before: opts.before } : {}), ...(opts.thread ? { thread: opts.thread } : {}) }));
      },
      slackRead: (team, channel, ts) => post(inboxOp({ op: "slack.inbox.read", team, channel, ts })),
      slackSend: async (team, channel, text, thread, mentions, people) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.send", team, channel, text, ...(thread ? { thread } : {}), ...(mentions?.length ? { mentions } : {}), ...(people?.length ? { people } : {}) }), 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackFile: (team, channel, ts, id, thumb) => {
        const key = `${slackFrom.current ?? ""}/${team}/${channel}/${id}/${thumb ? "t" : "f"}`;
        let p = slackFiles.current.get(key);
        if (!p) {
          p = ask(inboxOp({ op: "slack.inbox.file", team, channel, ts, id, thumb }), 5 * 60_000).then((reply) => {
            if (reply.error || typeof reply.data !== "string") {
              // Asked again next time: it may be allowed by then.
              slackFiles.current.delete(key);
              return { error: (reply.error as string | undefined) ?? "Slack did not send the file." };
            }
            const mime = (reply.mime as string | undefined) || "application/octet-stream";
            return { url: URL.createObjectURL(base64ToBlob(reply.data, mime)), mime };
          });
          slackFiles.current.set(key, p);
        }
        return p;
      },
      slackUpload: async (team, channel, files, text, thread, mentions, people) => {
        const big = files.map((f) => tooLarge(f.size)).find(Boolean);
        if (big) return { error: big };
        const sent = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, data: await fileToBase64(f) })));
        const reply = await ask(inboxOp({ op: "slack.inbox.upload", team, channel, files: sent, text, ...(thread ? { thread } : {}), ...(mentions?.length ? { mentions } : {}), ...(people?.length ? { people } : {}) }), 10 * 60_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackFavorite: (team, channel, on) => post(inboxOp({ op: "slack.inbox.favorite", team, channel, on })),
      slackMute: (team, channel, on, ifUnset) => post(inboxOp({ op: "slack.inbox.mute", team, channel, on, ifUnset })),
      slackPeople: async () => {
        const reply = await ask(inboxOp({ op: "slack.inbox.people" }), 30_000);
        return reply.error ? [] : ((reply.people as SlackPerson[] | undefined) ?? []);
      },
      slackNames: async (ids, agentId) => {
        if (!ids.length) return {};
        const reply = await ask({ op: "slack.people", ids, ...(agentId ? { agentId } : {}) }, 30_000);
        return reply.error ? {} : ((reply.people as Record<string, string> | undefined) ?? {});
      },
      slackSearch: async (query) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.search", query }), 10_000);
        return Array.isArray(reply.matches) ? reply.matches as SlackSearchHit[] : [];
      },
      slackOpenThread: async (team, channel) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.openThread", team, channel }), 120_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackSyncSeen: () => post(inboxOp({ op: "slack.inbox.sync.seen" })),
      slackSyncRetry: () => post(inboxOp({ op: "slack.inbox.sync.retry" })),
      slackChannels: async () => {
        const reply = await ask(inboxOp({ op: "slack.inbox.channels" }), 60_000);
        return reply.error ? { error: reply.error as string } : { channels: reply.channels as SlackChannel[] };
      },
      slackImport: async (channel, on) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.import", channel, on }), 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackAutoImport: async (on) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.autoImport", on }), 60_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackReact: async (team, channel, ts, name, add) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.react", team, channel, ts, name, add }), 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      openMermaid: async (sessionId, path) => {
        const reply = await ask({ op: "mermaid.openFile", sessionId, path }, 15_000);
        return reply.id ? { id: String(reply.id) } : { error: reply.error ?? "The diagram could not be opened." };
      },
      openMarkdown: async (sessionId, path) => {
        const reply = await ask({ op: "markdown.open", sessionId, path }, 15_000);
        return typeof reply.id === "string" ? reply.id : undefined;
      },
      readMarkdown: async (sessionId, path) => {
        const reply = await ask({ op: "markdown.get", sessionId, path }, 15_000);
        return typeof reply.text === "string" ? { text: reply.text } : { error: reply.error ?? "The Markdown file could not be read." };
      },
      saveMarkdown: async (sessionId, path, base, text) => {
        const reply = await ask({ op: "markdown.save", sessionId, path, base, text }, 15_000);
        return reply.op === "markdown.saved" ? {} : { error: reply.error ?? "The Markdown file could not be saved." };
      },
      mermaidBoard: async ({ sessionId, id }, graph) => {
        const reply = await ask({ op: "mermaid.toBoard", sessionId, id, graph }, 15_000);
        return reply.id ? { id: String(reply.id) } : { error: reply.error ?? "The board could not be created." };
      },
      loadArtifact: async (sessionId, id, version) => {
        const reply = await ask({ op: "artifact.get", sessionId, id, ...version }, 15_000);
        return reply.artifact ? { artifact: reply.artifact as Artifact } : { error: reply.error ?? "The artifact did not load." };
      },
      editArtifact: async ({ sessionId, id, revision }, patch, options) => {
        const reply = await ask({ op: "artifact.edit", sessionId, id, revision, patch, ...options }, 30_000);
        return reply.error ? { error: String(reply.error) } : {};
      },
      widget: (sessionId, id) => {
        const key = `${sessionId}\n${id}`;
        let p = widgets.get(key);
        if (!p) {
          p = ask({ op: "widget.get", sessionId, id }, 60_000).then((r) => (r.widget ? { widget: r.widget as WidgetRecord } : { error: r.error ?? "The widget did not load." }));
          // A failure (host offline) is tried again next time.
          p.then((r) => r.error && widgets.delete(key));
          widgets.set(key, p);
        }
        return p;
      },
      widgetCall: (sessionId, id, tool, args, allowNotionEmbed) =>
        ask({ op: "widget.call", sessionId, id, tool, arguments: args, ...(allowNotionEmbed ? { allowNotionEmbed: true } : {}) }, 150_000).then((r) => (r.error ? { error: String(r.error) } : { result: r.result })),
    }),
    [],
  );

  return { state, actions, navigation: { back: nav.index > 0, forward: nav.index < tip } };
}
