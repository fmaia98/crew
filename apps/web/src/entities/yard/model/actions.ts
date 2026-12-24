import type {
  Agent,
  AgentRequest,
  Artifact,
  ArtifactPatch,
  ArtifactRef,
  Attachment,
  Automation,
  ConnectorEngine,
  Decision,
  DesignAccount,
  DesignBrief,
  Engine,
  KillReply,
  PeekResult,
  Permission,
  ReviewData,
  ReviewStory,
  SlackAppMember,
  SlackChannel,
  SlackPerson,
  SlackSearchHit,
  SlackView,
  VoiceStatus,
} from "@/shared/api";
import type { Route } from "@/shared/config";
import type { WidgetRecord } from "@/shared/lib";

export type VoiceChange = { language: string } | { model: string } | { download: string };

export interface PromptSkill {
  name: string;
  description: string;
}

export type UploadTarget = { host?: string; sessionId?: string };

export type SlackOp = "slack.me.retry" | "slack.allow" | "slack.disallow";
export type SlackAppOp =
  | "slack.grant"
  | "slack.me.create"
  | "slack.me.authorize"
  | "slack.me.files"
  | "slack.me.userToken"
  | "slack.me.appToken"
  | "slack.me.remove"
  | "slack.app.create"
  | "slack.app.authorize"
  | "slack.app.botToken"
  | "slack.app.appToken"
  | "slack.app.allow"
  | "slack.app.disallow"
  | "slack.app.remove"
  | "slack.app.icon"
  | "slack.publicUrl";

export type FileRead = { name: string; path: string; data: Uint8Array } | { error: string };

export interface Actions {
  askAgent(agentId: string, text: string, attachments?: string[]): Promise<{ sessionId?: string; error?: string }>;
  saveAgent(agent: Partial<Agent>): Promise<{ agent?: Agent; error?: string }>;
  deleteAgent(id: string): Promise<{ error?: string }>;
  agentSeen(id: string): void;
  newAgent(choice: { engine: string; model: string; effort: string }): Promise<{ agent?: Agent; error?: string }>;
  answerRequest(id: string, part: keyof AgentRequest, allow: boolean): void;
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
    account?: string;
    worktree: boolean;
    branch?: string;
    base?: string;
    host?: string;
    parent?: string;
    attachments?: string[];
  }): void;
  post(msg: object): void;
  onTerm(listener: (msg: any) => void): () => void;
  send(sessionId: string, text: string, attachments?: string[]): void;
  upload(file: File, target: UploadTarget): Promise<Attachment>;
  transcribe(audio: Blob, target: UploadTarget): Promise<string>;
  voiceReady(target: UploadTarget): Promise<boolean>;
  voiceSettings(host: string, change?: VoiceChange): Promise<VoiceStatus>;
  attachmentUrl(sessionId: string, attachment: Attachment): Promise<string>;
  readFile(sessionId: string, path: string): Promise<FileRead>;
  setModel(sessionId: string, model: string, effort: string): void;
  setServiceTier(sessionId: string, serviceTier: string): void;
  setPermission(sessionId: string, permission: Permission): void;
  handoff(sessionId: string, engine: Engine, model: string, effort: string, account?: string): void;
  handoffToHost(input: {
    sessionId: string;
    host: string;
    cwd: string;
    engine: Engine;
    model: string;
    effort: string;
    account: string;
    base?: string;
  }): Promise<{ error?: string }>;
  linkSession(sessionId: string, parent: string | null): void;
  unlinkHandover(sessionId: string): void;
  interrupt(sessionId: string): void;
  loadPressure(host: string, before: number): void;
  approve(sessionId: string, requestId: string, decision: Decision, answers?: Record<string, string>): void;
  connectorResolve(sessionId: string, requestId: string, service: string, outcome: "connected" | "skipped"): void;
  designAccounts(sessionId: string): Promise<{ accounts: DesignAccount[]; suggested: string | null; last: string | null } | { error: string }>;
  startDesign(
    sessionId: string,
    brief: DesignBrief,
    account: string,
    requestId?: string,
    remember?: boolean,
  ): Promise<{ sessionId: string } | { error: string }>;
  declineDesign(sessionId: string, requestId: string): void;
  continueDesign(sessionId: string, account: string): Promise<{ sessionId: string } | { error: string }>;
  pickDesign(sessionId: string, direction: string, round: number): Promise<{ error?: string }>;
  designFrame(sessionId: string, round: number, name: string): Promise<{ html: string } | { error: string }>;
  loadChanges(sessionId: string): void;
  startNow(sessionId: string): void;
  remove(sessionId: string, removeWorktree?: boolean): void;
  loadBranches(cwd: string, host: string): void;
  listDirs(path: string, host: string): void;
  rename(sessionId: string, title: string): Promise<{ error?: string }>;
  setPinned(sessionId: string, pinned: boolean): void;
  unqueue(sessionId: string, id: string, drop?: boolean): void;
  steerQueued(sessionId: string, id: string): void;
  setArchived(sessionId: string, archived: boolean): void;
  setGroup(sessionId: string, group: string | null): void;
  place(sessionId: string, update: { pinned?: boolean; group?: string | null }): void;
  login(host: string, engine: Engine, account?: string): void;
  loginCode(host: string, engine: Engine, code: string, account?: string): void;
  loginChoose(host: string, provider: string, method: number, account?: string): void;
  listClaudeSessions(host: string): void;
  importClaudeSession(host: string, claudeSessionId: string): void;
  clearImportError(): void;
  loginCancel(host: string, engine: Engine, account?: string): void;
  addAccount(host: string, engine: Engine, name: string): void;
  removeAccount(host: string, id: string): void;
  refreshUsage(host: string, engine: Engine, account: string): Promise<{ error?: string }>;
  resetUsage(host: string, engine: Engine, account: string, id: string | null): Promise<{ outcome?: string; error?: string }>;
  loadPr(sessionId: string): void;
  loadReview(sessionId: string): Promise<{ review?: ReviewData; error?: string }>;
  writeStory(sessionId: string): Promise<{ story?: ReviewStory; error?: string }>;
  mergePr(sessionId: string, number: number, method: "squash" | "merge" | "rebase"): Promise<{ ok?: boolean; error?: string }>;
  approvePr(sessionId: string, number: number): Promise<{ ok?: boolean; error?: string }>;
  createdPrs(sessionId: string): Promise<string[] | { error: string }>;
  loadProcs(sessionId: string): void;
  killProc(
    sessionId: string,
    pid: number,
    start: number | undefined,
    signal: "term" | "kill",
    tree: boolean,
  ): Promise<KillReply | { error: string; hostId?: string }>;
  peekPr(sessionId: string, url: string): Promise<PeekResult>;
  addHost(input: { name: string; kind: "ssh" | "direct"; destination?: string; remotePort?: number; url?: string }): void;
  removeHost(hostId: string): void;
  installHost(hostId: string): void;
  saveAutomation(host: string, automation: Partial<Automation>): Promise<{ automation?: Automation; error?: string }>;
  deleteAutomation(host: string, id: string): void;
  runAutomation(host: string, id: string): Promise<{ outcome?: string; sessionId?: string; reason?: string; error?: string }>;
  mcpStatus(host: string, engine: ConnectorEngine, account?: string): void;
  mcpAuth(host: string, engine: ConnectorEngine, account: string, server: string): void;
  mcpCallback(host: string, engine: ConnectorEngine, account: string, server: string, url: string): void;
  mcpReconnect(host: string, engine: ConnectorEngine, account: string, server: string): void;
  mcpAdd(host: string, engine: ConnectorEngine, account: string, name: string, url: string): void;
  mcpRemove(host: string, engine: ConnectorEngine, account: string, server: string): void;
  mcpChangeClear(host: string, engine: ConnectorEngine, account: string, name: string): void;
  mcpAuthClear(host: string, engine: ConnectorEngine, account: string, server: string): void;
  slack(op: SlackOp, fields?: Record<string, unknown>): void;
  slackLoad(team: string, channel: string, opts?: { before?: string; thread?: string }): void;
  slackRead(team: string, channel: string, ts: string): void;
  slackSend(team: string, channel: string, text: string, thread?: string, mentions?: string[], people?: string[]): Promise<{ error?: string }>;
  slackFile(team: string, channel: string, ts: string, id: string, thumb: boolean): Promise<{ url?: string; mime?: string; error?: string }>;
  slackUpload(team: string, channel: string, files: File[], text: string, thread?: string, mentions?: string[], people?: string[]): Promise<{ error?: string }>;
  slackFavorite(team: string, channel: string, on: boolean): void;
  slackMute(team: string, channel: string, on: boolean, ifUnset?: boolean): void;
  slackPeople(): Promise<SlackPerson[]>;
  slackNames(ids: string[], agentId?: string): Promise<Record<string, string>>;
  slackSearch(query: string): Promise<SlackSearchHit[]>;
  slackOpenThread(team: string, channel: string): Promise<{ error?: string }>;
  slackSyncSeen(): void;
  slackSyncRetry(): void;
  slackReact(team: string, channel: string, ts: string, name: string, add: boolean): Promise<{ error?: string }>;
  slackChannels(): Promise<{ channels?: SlackChannel[]; error?: string }>;
  slackImport(channel: string, on: boolean): Promise<{ error?: string }>;
  slackAutoImport(on: boolean): Promise<{ error?: string }>;
  openMermaid(sessionId: string, path: string): Promise<{ id?: string; error?: string }>;
  openMarkdown(sessionId: string, path: string): Promise<string | undefined>;
  readMarkdown(sessionId: string, path: string): Promise<{ text: string } | { error: string }>;
  saveMarkdown(sessionId: string, path: string, base: string, text: string): Promise<{ error?: string }>;
  mermaidBoard(
    reference: ArtifactRef,
    graph: { nodes: { id: string; label: string }[]; edges: { id: string; from: string; to: string; label?: string; style?: "solid" | "dashed" }[] },
  ): Promise<{ id?: string; error?: string }>;
  loadArtifact(sessionId: string, id: string, version?: { revision?: number; turn?: number }): Promise<{ artifact?: Artifact; error?: string }>;
  editArtifact(reference: ArtifactRef, patch: ArtifactPatch, options?: { change?: string; sendNow?: boolean }): Promise<{ error?: string }>;
  widget(sessionId: string, id: string): Promise<{ widget?: WidgetRecord; error?: string }>;
  widgetCall(
    sessionId: string,
    id: string,
    tool: string,
    args: Record<string, unknown>,
    allowNotionEmbed?: boolean,
  ): Promise<{ result?: unknown; error?: string }>;
}
