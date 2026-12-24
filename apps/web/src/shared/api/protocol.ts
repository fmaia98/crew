export type Engine = "claude" | "codex" | "opencode" | "grok" | "gemini" | "antigravity";
export type Status = "idle" | "queued" | "running" | "needs_approval" | "error";
export type Decision = "allow" | "allow_always" | "deny";

export type Permission = "ask" | "acceptEdits" | "plan" | "full";

export const SESSION_TITLE_LIMIT = 60;

export interface WaitingRequest {
  requestId: string;
  kind?: string;
  title?: string;
  detail?: string;
  questions?: Question[];
  at: number;
  notifiedAt?: number;
  remindedAt?: number;
  reminders?: number;
}

export interface SessionMeta {
  id: string;
  title: string;
  titleSource?: "auto" | "user";
  engine: Engine;
  model: string;
  effort: string;
  serviceTier?: string;
  cwd: string;
  status: Status;
  host: string;
  branch?: string | null;
  repo?: string | null;
  permission?: Permission;
  account?: string;
  parent?: string | null;
  handoffKey?: string;
  handoffFrom?: string;
  kind?: "design" | "linked";
  design?: DesignState | null;
  needsDesign?: (DesignBrief & { requestId: string; at?: number }) | null;
  pinned?: boolean;
  archived?: boolean;
  group?: string | null;
  automation?: string | null;
  agent?: string | null;
  slackPlace?: string;
  priorityPressure?: string;
  slackAccess?: { id: string };
  lastMessage?: string | null;
  freshContext?: string | null;
  needsYou?: { message: string; at: number } | null;
  needsConnector?: { requestId: string; service: string; at?: number; outcome?: "connected" | "skipped" }[] | null;
  background?: string[];
  answering?: MessageOrigin[];
  finishedAt?: number;
  turnEndedAt?: number | null;
  lastTurn?: "completed" | "failed" | "interrupted" | null;
  claudeResumeAt?: number;
  claudeResumeHold?: { token: string; until: number };
  pending?: PendingMessage[];
  waiting?: WaitingRequest[];
  createdAt: number;
  updatedAt: number;
}

export interface DesignState {
  url?: string;
  title?: string;
  updatedAt?: string;
  version?: string;
  expected?: number | null;
  directions?: number | null;
  sizes?: string[];
  ready?: string[];
  brief?: { brief: string; screens: string[]; sizes: string[]; directions: number | null; files: string[] };
  limit?: { window: string | null; resetsAt: number | null; at: number };
  continues?: string;
  continuedIn?: string;
  picked?: DesignPick | null;
  rounds: { round: number; at: number; version?: string | null; frames: { name: string; bytes: number }[] }[];
}

export interface DesignPick {
  direction: string;
  round: number;
  status: "writing" | "done" | "failed";
}

export interface DesignHandback {
  session: string;
  title: string;
  direction: string;
  round: number;
  url?: string | null;
  frames: string[];
  spec: { tokens: string; components: string; states: string; build: string };
  specPath: string;
  comments: number;
  at?: number;
}

export interface DesignBrief {
  brief: string;
  screens: string[];
  sizes: string[];
  directions: number;
  files: string[];
}

export interface DesignAccount {
  account: string;
  name: string;
  available: boolean | null;
  used: number | null;
}

export interface PendingMessage {
  id: string;
  text: string;
  attachments?: Attachment[];
  at: number;
  origin?: MessageOrigin;
}

export type MessageOrigin =
  | { kind: "user" }
  | { kind: "agent" | "agentReply"; agentId: string; name: string; handle?: string; hops: number; readOnly?: boolean }
  | { kind: string; [field: string]: unknown };

export interface SlackOrigin {
  kind: "slack";
  fromCrew?: boolean;
  sharedDm?: boolean;
  slackPermission?: Permission;
  team: string;
  channel: string;
  channelName: string;
  threadTs: string;
  ts: string;
  user: string;
  userName: string;
  watched?: boolean;
  count?: number;
}

export interface SlackPlace {
  key: string;
  agentId: string;
  sessionId: string;
  name: string;
  at: number;
}

export interface SlackView {
  me?: SlackMe | null;
  allowed: { id: string; name: string }[];
  places?: SlackPlace[];
  workspaces?: { teamId: string; teamName: string }[];
  personalInbox?: boolean;
  agentApps?: Record<string, SlackAgentApp>;
  publicUrl?: string;
  publicUrlFixed?: boolean;
  publicCheck?: string | null;
  canRedirect?: boolean;
  hosts?: Record<
    string,
    {
      workspaces?: { teamId: string; teamName: string }[];
      canRedirect?: boolean;
      publicUrl?: string;
      me?: SlackMe | null;
      ownerPost?: SlackOwnerPost | null;
      ownerPostError?: string | null;
    }
  >;
  ownerPost?: SlackOwnerPost | null;
  ownerPostError?: string | null;
}

export interface SlackOwnerPost {
  teamId: string;
  userId: string;
  token: string;
}

export interface SlackMe {
  step: "install" | "appToken" | "ready";
  appId: string;
  teamId: string;
  teamName: string;
  userName: string;
  userId?: string;
  canRedirect: boolean;
  authorizeUrl?: string;
  userToken: string;
  appToken: string;
  state?: "connecting" | "connected" | "error" | "off";
  handle?: string;
  error?: string | null;
  files?: boolean;
  filesAsked?: boolean;
  autoImport?: boolean;
}

export interface SlackConversation {
  team: string;
  id: string;
  kind: "im" | "mpim" | "channel" | "group";
  name: string;
  peer: string;
  lastTs: string;
  lastRead: string;
  unread: number;
  mentions?: number;
  preview?: string;
  previewFrom?: string;
  favorite?: boolean;
  muted?: boolean | null;
  imported?: boolean;
  opened?: boolean;
  face?: string;
}

export interface SlackThread {
  team: string;
  channel: string;
  conversation: string;
  thread: string;
  latest: string;
  mention: string | null;
  preview: string;
  previewRaw?: string;
  replies: number;
  authorId?: string;
  author?: string;
  face?: string;
  users?: Record<string, string>;
}

export type SlackSearchHit = Pick<SlackThread, "team" | "channel" | "conversation" | "thread" | "latest" | "preview" | "author">;

export interface SlackSync {
  running: boolean;
  first: boolean;
  seen: boolean;
  done: number;
  total: number;
  current: string;
  error: string | null;
  channels: string[];
}

export interface SlackAppMember {
  id: string;
  name: string;
  realName: string;
  handle: string;
}

export interface SlackPerson {
  id: string;
  name: string;
  face: string;
}

export interface SlackAttachment {
  color?: string;
  pretext?: string;
  author?: string;
  title?: string;
  titleLink?: string;
  text?: string;
  fields?: { title: string; value: string; short: boolean }[];
  footer?: string;
}

export interface SlackChannel {
  id: string;
  name: string;
  private: boolean;
  imported: boolean;
}

export interface SlackFile {
  name: string;
  url?: string;
  kind?: string;
  id?: string;
  size?: number;
  thumb?: boolean;
  w?: number;
  h?: number;
}

export interface SlackMessage {
  ts: string;
  threadTs?: string;
  user: string;
  username?: string;
  text: string;
  edited: boolean;
  deleted: boolean;
  replyCount: number;
  reactions: { name: string; users: string[] }[];
  files: SlackFile[];
  subtype?: string;
  icon?: string;
  attachments?: SlackAttachment[];
}

export interface SlackPage {
  messages: SlackMessage[];
  users: Record<string, string>;
  faces: Record<string, string>;
  more: boolean;
  loading: boolean;
}

export interface SlackAgentApp {
  step: "install" | "appToken" | "ready";
  appId: string;
  teamId: string;
  teamName: string;
  handle: string;
  botUser?: string;
  ownerName: string;
  allowed?: { id: string; name: string; permission: Permission; inherited?: boolean }[];
  ownerDmSync?: boolean;
  canRedirect: boolean;
  authorizeUrl?: string;
  eventsUrl?: string;
  syncError?: string | null;
  iconKey?: string;
  state?: "connecting" | "connected" | "error" | "events";
  error?: string | null;
}

export type ModelServiceTier = { id: string; name: string; description: string };

export interface ModelInfo {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort?: string;
  isDefault?: boolean;
  serviceTiers?: ModelServiceTier[];
  accounts?: string[];
}

export type Models = Partial<Record<Engine, ModelInfo[]>>;

export interface Host {
  id: string;
  name: string;
  cpu: number;
  cores: number;
  load: number;
  memUsed: number;
  memTotal: number;
  diskUsed: number;
  diskTotal: number;
  cpuHistory: number[];
  pressure?: string | null;
  sessions?: SessionUsage[];
  queued?: { id: string; reason: string }[];
  limits?: { minFreeBytes: number; forced: boolean; cpuBusyPercent?: number };
  swapUsed?: number;
  swapTotal?: number;
  episode?: PressureEpisode | null;
  episodes?: PressureEpisode[];
  stalled?: { id: string; quietSecs: number }[];
}

export type PressureReason = "cpu" | "load" | "memory" | "swap" | "forced";

export interface PressureSession {
  id: string;
  title: string;
  engine: Engine;
  automation?: string;
  cpuCores: number;
  memBytes: number;
}

export interface PressureProc {
  pid: number;
  name: string;
  cmd: string;
  cpuCores: number;
  memBytes: number;
}

export interface PressureEpisode {
  id: string;
  start: number;
  end: number | null;
  lastSeen: number;
  reasons: PressureReason[];
  peak: { cpu?: number; load: number; cores: number; memUsed: number; memTotal: number; swapUsed: number; swapTotal: number };
  top: { at: number; load: number; memUsed: number; swapUsed: number; sessions: PressureSession[]; procs: PressureProc[] };
}

export interface HostEntry {
  id: string;
  name: string;
  kind: "ssh" | "direct";
  destination?: string;
  remotePort?: number;
  url?: string;
  status: "connecting" | "connected" | "error";
  error?: string;
  noDaemon?: boolean;
  ownAgents?: boolean;
}

export interface SessionUsage {
  id: string;
  cpuCores: number;
  memBytes: number;
}

export interface RateWindow {
  usedPercent: number;
  windowDurationMins?: number | null;
  resetsAt?: number | null;
}

export interface LimitWindow {
  utilization: number | null;
  resetsAt: number | null;
  label?: string;
  order?: number;
}

export interface CodexLimit {
  limitId?: string | null;
  limitName?: string | null;
  normalModelSlug?: string | null;
  primary?: RateWindow | null;
  secondary?: RateWindow | null;
}

export interface CodexResetCredit {
  id?: string;
  status?: string;
  title?: string | null;
  expiresAt?: number | null;
}

export interface ClaudeReset {
  id: string;
  name: string;
  label: string;
  left: number;
  total: number;
  endsAt: number | null;
  clears: string[];
  usableNow: boolean;
  givesBackWeekly: boolean;
}

export interface Usage {
  claude?: {
    status?: string;
    windows?: Record<string, LimitWindow>;
    fiveHour?: number | null;
    sevenDay?: number | null;
    resets?: ClaudeReset[];
    resetsReadAt?: number;
  };
  codex?: CodexLimit & {
    byLimitId?: Record<string, CodexLimit> | null;
    resetCredits?: { availableCount?: number; credits?: CodexResetCredit[] | null } | null;
  };
  grok?: { windows?: Record<string, LimitWindow> };
  opencode?: { windows?: Record<string, LimitWindow> };
  antigravity?: { windows?: Record<string, LimitWindow> };
  accounts?: Record<string, any>;
}

export interface AccountEntry {
  id: string;
  engine: Engine;
  name: string;
}

export interface ChangedFile {
  path: string;
  from?: string;
  diff?: string;
  kind?: string;
  added?: number | null;
  removed?: number | null;
  untracked?: boolean;
}

export interface Changes {
  files?: ChangedFile[];
  diff?: string;
  truncated?: boolean;
  branch?: string;
  error?: string;
}

export interface PrCheck {
  name: string;
  workflow?: string | null;
  result: "passed" | "failed" | "running" | "skipped" | "neutral";
  url?: string | null;
}

export interface PrComment {
  author: string;
  body: string;
  url?: string | null;
}

export interface PrThread {
  path: string;
  line: number | null;
  resolved: boolean;
  outdated: boolean;
  comments: PrComment[];
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  base: string;
  head: string;
  reviewDecision?: string | null;
  mergeable?: string | null;
  mergeState?: string | null;
  checks: PrCheck[];
  checksTruncated?: boolean;
  threads: PrThread[];
  threadsError?: string;
}

export interface ReviewHunk {
  id: string;
  file: string;
  status: "modified" | "added" | "deleted" | "renamed";
  header: string;
  oldStart: number;
  newStart: number;
  lines: string[];
  add: number;
  del: number;
  cut?: number;
  note?: string;
  moment?: number;
}

export interface ReviewMoment {
  id: number;
  kind: "you" | "agent" | "commit" | "test" | "edit" | "attempt";
  at: number;
  label: string;
  text?: string;
  hunks?: string[];
  dropped?: string[];
  file?: string;
  files?: string[];
  sha?: string;
  ok?: boolean;
}

export interface ReviewChapter {
  title: string;
  why: string;
  kind: "main" | "tests" | "routine";
  hunks: string[];
  cites: number[];
}

export interface ReviewStory {
  summary: string;
  chapters: ReviewChapter[];
  head?: string;
  model?: string;
  at?: number;
}

export interface ReviewData {
  pr: PullRequest & { headSha: string; author?: string | null; additions?: number; deletions?: number };
  ask: ReviewMoment | null;
  hunks: ReviewHunk[];
  moments: ReviewMoment[];
  story: ReviewStory | null;
  writing: boolean;
}

export interface BranchList {
  op: "git.branches";
  cwd: string;
  hostId?: string;
  current?: string;
  branches?: string[];
  missing?: boolean;
  error?: string;
}

export interface HostInstallMsg {
  op: "host.install";
  hostId: string;
  line?: string;
  done?: boolean;
  ok?: boolean;
}

export interface EngineState {
  installed: boolean;
  loggedIn: boolean | null;
  account?: string | null;
  plan?: string | null;
  providers?: string[];
  error?: string;
}
export type EngineStates = Partial<Record<Engine, EngineState>> & {
  accounts?: Record<string, EngineState>;
};

export interface LoginState {
  command?: string;
  state: "starting" | "terminal" | "providers" | "key" | "code" | "url" | "checking" | "done" | "failed" | "cancelled";
  url?: string;
  code?: string | null;
  error?: string;
  providers?: LoginProvider[];
  provider?: string;
  instructions?: string;
  label?: string;
}

export interface LoginProvider {
  id: string;
  name: string;
  connected: boolean;
  methods: { index: number; type: "api" | "oauth"; label: string }[];
}

export interface DirList {
  op: "fs.dirs";
  path: string;
  hostId?: string;
  dirs?: { name: string; git: boolean }[];
  missing?: string;
  file?: string;
  error?: string;
}

export interface WorktreeRemoved {
  op: "worktree.removed";
  sessionId: string;
  branchDeleted: boolean;
  message: string;
}

export interface TermInfo {
  termId: string;
  title: string;
  exited?: boolean;
}

export interface TermOpened {
  op: "term.opened";
  sessionId: string;
  termId: string;
  title: string;
  exited?: boolean;
  offset: number;
  data: string;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  path: string;
}

export interface VoiceText {
  op: "voice.text";
  ref?: string;
  text?: string;
  error?: string;
  code?: "no-transcriber";
}

export interface VoiceModel {
  file: string;
  name: string;
  sizeMb: number;
  hint?: string;
  englishOnly: boolean;
  installed: boolean;
}

export interface VoiceStatus {
  op: "voice.status";
  ref?: string;
  error?: string;
  voice: VoiceInfo;
}

export type VoiceInfo = ({ available: true; model: string } | { available: false; missing: string[] }) & {
  language: string;
  models: VoiceModel[];
  fixed: { language: boolean; model: boolean };
  download?: { file: string; received: number; total: number | null };
  downloadError?: { file: string; error: string };
};

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 20;

export interface QueueReturned {
  op: "queue.returned";
  sessionId: string;
  id?: string;
  text: string;
  attachments?: Attachment[];
}

export interface AttachStored {
  op: "attach.stored";
  ref: string;
  hostId?: string;
  attachment?: Attachment;
  error?: string;
}

export interface AttachData {
  op: "attach.data";
  ref?: string;
  sessionId: string;
  id: string;
  mime?: string;
  data?: string;
  error?: string;
}

export interface ProcRow {
  pid: number;
  ppid: number;
  name: string;
  cmd: string;
  cpu: number;
  memBytes: number;
  ageSecs: number;
  origin: "agent" | "terminal";
  start?: number;
  engine?: boolean;
}

export interface KillReply {
  op: "session.killed";
  sessionId: string;
  pid: number;
  signal: "term" | "kill";
  tree: boolean;
  result: "killed" | "running" | "refused";
  reason?: string;
  running: number[];
}

export type PrResult =
  | Pick<PullRequest, "number" | "title" | "url">
  | { none: true; branch: string; defaultBranch?: string | null }
  | { repo: false }
  | { error: string; repo?: boolean; defaultBranch?: string | null };

export interface PrPeek {
  number: number;
  title: string;
  url: string;
  repo: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  author: string;
  base: string | null;
  head: string | null;
  reviewDecision?: string | null;
  mergeState?: string | null;
  additions?: number | null;
  deletions?: number | null;
  updatedAt?: string | null;
  checks: { passed: number; failed: number; running: number; failing: string[] };
}

export interface PrPeekReply {
  op: "pr.peek";
  sessionId: string;
  ref?: string;
  url: string;
  pr?: PrPeek;
  error?: string;
}

export interface Question {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
  secret?: boolean;
  other?: boolean;
}

export type ArtifactKind = "board" | "mermaid" | "images" | "todo" | "markdown" | "design";

export interface ArtifactRef {
  id: string;
  sessionId: string;
  kind: ArtifactKind;
  title: string;
  updatedAt: number;
  revision: number;
  turn?: number;
  source?: string;
  summary?: string;
}

export interface Artifact extends ArtifactRef {
  data: Record<string, unknown>;
}

export interface ArtifactPatch {
  title?: string;
  summary?: string | null;
  data?: Record<string, unknown>;
}

export type AgentEvent =
  | { type: "user_message"; text: string; attachments?: Attachment[]; steered?: boolean; at?: number; origin?: MessageOrigin }
  | { type: "turn_started"; at?: number }
  | { type: "turn_completed"; status: string; at?: number }
  | { type: "assistant_delta"; itemId: string; text: string }
  | { type: "assistant_message"; itemId: string; text: string; at?: number }
  | { type: "reasoning_delta"; itemId: string; text: string }
  | { type: "reasoning"; itemId: string; text: string }
  | { type: "tool_started"; itemId: string; kind: string; title: string; detail: string; input?: unknown; agent?: string; parent?: string }
  | { type: "tool_completed"; itemId: string; ok: boolean; output?: string | null; note?: string | null; ms?: number | null; app?: WidgetRef }
  | { type: "artifact"; artifact: ArtifactRef; userEdit?: string }
  | { type: "artifact_edits_sent"; through: number }
  | { type: "file_change"; itemId: string; files: ChangedFile[] }
  | { type: "approval_request"; requestId: string; kind: string; title: string; detail: string; itemId?: string | null; at?: number; questions?: Question[] }
  | { type: "approval_resolved"; requestId: string; decision: Decision; at?: number; answers?: Record<string, string> }
  | { type: "error"; message: string }
  | { type: "note"; text: string; session?: string }
  | { type: "queued"; reason: string; text?: string; attachments?: Attachment[] }
  | { type: "connector_request"; requestId: string; service: string; reason: string; at?: number }
  | { type: "connector_resolved"; requestId: string; outcome: "connected" | "skipped"; at?: number }
  | ({ type: "design_request"; requestId: string; at?: number } & DesignBrief)
  | { type: "design_resolved"; requestId: string; outcome: "started" | "declined"; session?: string; at?: number }
  | ({ type: "design_handback" } & DesignHandback);

export interface ToolItem {
  kind: "tool";
  key: string;
  itemId: string;
  toolKind: string;
  title: string;
  detail: string;
  state: "running" | "ok" | "failed";
  asked?: "waiting" | "denied" | "unanswered";
  input?: unknown;
  output?: string | null;
  agent?: string;
  parent?: string;
  ms?: number;
  steps?: ToolItem[];
  app?: WidgetRef;
}

export interface WidgetRef {
  id: string;
  server: string;
  tool: string;
}

export interface McpServer {
  name: string;
  status: "connected" | "needs-auth" | "failed" | "pending" | "disabled" | string;
  source: string;
  tools: number;
  appTools: number;
  error?: string;
  origin?: string;
  app?: boolean;
  installUrl?: string;
}

export type ConnectorEngine = Engine | "crew";

export interface McpStatus {
  engine: ConnectorEngine;
  account: string;
  servers?: McpServer[];
  error?: string;
  at?: number;
}

export interface McpAuthState {
  state: "starting" | "open" | "sending" | "done" | "failed";
  url?: string;
  paste?: boolean;
  error?: string;
}

export type Item =
  | { kind: "user"; key: string; text: string; attachments?: Attachment[]; steered?: boolean; at?: number; origin?: MessageOrigin }
  | { kind: "assistant"; key: string; itemId: string; text: string; streaming: boolean; at?: number }
  | { kind: "reasoning"; key: string; itemId: string; text: string; streaming: boolean }
  | { kind: "turn"; key: string; start?: number; end?: number; status: string }
  | ToolItem
  | { kind: "artifact"; key: string; artifact: ArtifactRef; pendingEdit?: number; previous?: ArtifactRef[] }
  | { kind: "diff"; key: string; files: ChangedFile[] }
  | {
      kind: "approval";
      key: string;
      requestId: string;
      approvalKind: string;
      title: string;
      detail: string;
      decision: Decision | null;
      questions?: Question[];
      answers?: Record<string, string>;
      itemId?: string;
      unanswered?: boolean;
      sending?: boolean;
      askedAt?: number;
      answeredAt?: number;
    }
  | { kind: "error"; key: string; message: string }
  | { kind: "note"; key: string; text: string; session?: string }
  | { kind: "queued"; key: string; reason: string }
  | { kind: "connector"; key: string; requestId: string; service: string; reason: string; outcome?: "connected" | "skipped" }
  | ({ kind: "design"; key: string; requestId: string; outcome?: "started" | "declined"; session?: string } & DesignBrief)
  | { kind: "design_handback"; key: string; handback: DesignHandback };

export interface ClaudeSessionRow {
  sessionId: string;
  title: string;
  cwd?: string | null;
  gitBranch?: string | null;
  lastModified: number;
  createdAt?: number | null;
  importedAs?: string | null;
}

export interface ClaudeSessionList {
  op: "claude.sessions";
  hostId?: string;
  sessions: ClaudeSessionRow[];
  error?: string;
}

export type Schedule =
  | { kind: "interval"; every: number; unit: "minutes" | "hours" }
  | { kind: "daily"; time: string }
  | { kind: "weekly"; day: number; time: string }
  | { kind: "manual" };

export interface AutomationWindow {
  start: string;
  end: string;
  days?: number[];
}

export interface LastRun {
  at: number;
  outcome: "started" | "skipped" | "failed";
  sessionId?: string | null;
  reason?: string | null;
}

export interface Automation {
  id: string;
  name: string;
  prompt: string;
  cwd: string;
  engine: Engine;
  model: string;
  effort: string;
  permission: Permission;
  base: string;
  schedule: Schedule;
  window?: AutomationWindow | null;
  skipWhileRunning: boolean;
  maxFiveHour: number | null;
  maxWeek: number | null;
  enabled: boolean;
  createdAt: number;
  nextRun: number | null;
  lastRun?: LastRun | null;
  mcp?: string[] | null;
}

export type AgentPresetColor = "blue" | "green" | "amber" | "rose" | "violet" | "teal" | "orange" | "slate";
export type AgentColor = AgentPresetColor | `#${string}`;
export type AgentFace = "smile" | "grin" | "wink" | "calm" | "glasses" | "bot" | "happy" | "curious";

export interface AgentRequest {
  cwd?: string;
  permission?: Permission;
  slack?: boolean;
}

export interface Agent {
  id: string;
  name: string;
  handle?: string;
  color: AgentColor;
  face: AgentFace | "";
  about: string;
  engine: Engine;
  model: string;
  effort: string;
  account: string;
  cwd: string;
  permission: Permission;
  instructions: string;
  memory: string;
  chat?: string | null;
  host?: string;
  previous?: string[];
  setup?: boolean;
  request?: AgentRequest | null;
  mcp?: string[] | null;
  watchOff?: boolean;
  watchFilter?: string;
  handOverError?: string;
  createdAt: number;
  updatedAt: number;
}
