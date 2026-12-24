import type {
  AccountEntry,
  Agent,
  AgentEvent,
  Automation,
  BranchList,
  Changes,
  ClaudeSessionList,
  DirList,
  EngineStates,
  Host,
  HostEntry,
  Item,
  LoginState,
  McpAuthState,
  McpStatus,
  MobileStatus,
  Models,
  PressureEpisode,
  ProcRow,
  PrResult,
  SessionMeta,
  SlackConversation,
  SlackPage,
  SlackSync,
  SlackView,
  Usage,
} from "@/shared/api";
import type { Route } from "@/shared/config";

export interface Thread {
  next: number;
  items: Item[];
  early: { seq: number; event: AgentEvent }[];
}

export interface State {
  mobile: MobileStatus;
  hostMobile: Record<string, MobileStatus>;
  slack: SlackView | null;
  slackInbox: SlackConversation[];
  slackSync: SlackSync | null;
  slackFrom: string | null;
  slackSides: Record<string, { inbox: SlackConversation[]; sync: SlackSync | null }>;
  slackPages: Record<string, SlackPage>;
  agents: Agent[];
  connected: boolean;
  route: Route;
  restore: string | null;
  sessions: Record<string, SessionMeta>;
  threads: Record<string, Thread>;
  changes: Record<string, Changes>;
  pr: Record<string, PrResult>;
  procs: Record<string, ProcRow[]>;
  pressureOlder: Record<string, { episodes: PressureEpisode[]; more: boolean; loading: boolean }>;
  hosts: HostEntry[];
  models: Record<string, Models>;
  usage: Record<string, Usage>;
  host: Record<string, Host>;
  localName: string;
  home: Record<string, string>;
  workspace: Record<string, string>;
  engines: Record<string, EngineStates>;
  accounts: Record<string, AccountEntry[]>;
  logins: Record<string, LoginState>;
  linkDown: Record<string, boolean>;
  hostEpoch: number;
  branches: Record<string, BranchList>;
  dirs: Record<string, DirList>;
  claudeSessions: Record<string, ClaudeSessionList>;
  importError: string | null;
  automations: Record<string, Automation[]>;
  mcp: Record<string, McpStatus & { loading?: boolean }>;
  mcpAuth: Record<string, McpAuthState>;
  mcpChange: Record<string, { state: "adding" | "removing" | "done" | "failed"; error?: string }>;
  installs: Record<string, { lines: string[]; running: boolean; ok?: boolean }>;
  error: string | null;
  errorCount: number;
  notice: string | null;
}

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

export function slackSource(state: Pick<State, "slack" | "hosts">): string | null {
  if (state.slack?.me?.step === "ready") return null;
  const sides = state.slack?.hosts ?? {};
  const order = state.hosts.map((h) => h.id);
  const ready = Object.keys(sides).filter((id) => sides[id].me?.step === "ready");
  ready.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return ready[0] ?? null;
}

export function slackMe(state: Pick<State, "slack" | "slackFrom">) {
  return (state.slackFrom ? state.slack?.hosts?.[state.slackFrom]?.me : state.slack?.me) ?? null;
}
