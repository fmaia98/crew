import { createInterface } from "node:readline";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { agentToolsProfile, isOwnTool, SERVER } from "./agentTools";
import { createApps } from "./apps";
import { connectors } from "./connectors";
import { createDesign, DESIGN_ENV, DESIGN_TOOLS, designPrompt } from "./design";
import { userMessage } from "./message";
import { oneShot } from "./oneshot";
import { modeFor, PERMISSION_MODE } from "./permission";
import { ASK_TOOL, answeredInput, questionRequest } from "./questions";
import { readOnly, restrictedProfile } from "./restricted";
import { type McpScope, scopeProfile } from "./scope";
import { createSubagents } from "./subagents";
import { describe as describeTool, EDIT_TOOLS, patchFor, resultText, short, toolStarted } from "./tools";
import { type ClaudeUsage, fiveHourResumeAt, mergeUsage } from "./usage";

type Decision = "allow" | "allow_always" | "deny";

const out = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

const mode = process.argv[2];
if (mode === "sessions" || mode === "messages" || mode === "usage" || mode === "models" || mode === "reset") {
  const done = (msg: unknown, code: number) => process.stdout.write(`${JSON.stringify(msg)}\n`, () => process.exit(code));
  try {
    done(await oneShot(mode, process.argv.slice(3)), 0);
  } catch (error: any) {
    done({ error: String(error?.message ?? error) }, 1);
  }
  await new Promise(() => {});
}
if (mode === "connectors") {
  await connectors(process.argv[3] || process.cwd());
  await new Promise(() => {});
}
const emit = (event: Record<string, unknown>) => out({ type: "event", event });

const idPrefix = crypto.randomUUID().slice(0, 8);
let counter = 0;
const nextId = (prefix: string) => `${prefix}-${idPrefix}-${++counter}`;

const queue: unknown[] = [];
let wake: (() => void) | null = null;
let closed = false;
async function* input() {
  while (true) {
    while (queue.length) yield queue.shift();
    if (closed) return;
    await new Promise<void>((resolve) => (wake = resolve));
  }
}

type Answer = { decision: Decision; answers?: unknown };
const waiting = new Map<string, (a: Answer) => void>();
let q: any = null;
let apps: ReturnType<typeof createApps> | null = null;
let usage: ClaudeUsage | null = null;
let cwd = process.cwd();

let startMode = "ask";
let firstTurn = true;
let userLines: Promise<void> = Promise.resolve();

async function run(start: {
  restricted?: boolean;
  slackGuest?: boolean;
  cwd: string;
  model: string;
  effort?: string;
  permission?: string;
  resume?: string | null;
  tools?: Record<string, unknown> | null;
  mcp?: McpScope;
  design?: { frames: string } | null;
}) {
  if (start.slackGuest && !readOnly(start)) throw new Error("A Slack guest turn requires the restricted profile.");
  cwd = start.cwd;
  startMode = start.permission ?? "ask";
  const subagents = createSubagents(cwd);

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key === "CLAUDECODE" || key.startsWith("CLAUDE_CODE_") || key.startsWith("CLAUDE_AGENT_SDK")) continue;
    env[key] = value;
  }

  const efforts = ["low", "medium", "high", "xhigh", "max"];
  const options: Record<string, unknown> = {
    cwd,
    model: start.model,
    env,
    includePartialMessages: true,
    permissionMode: PERMISSION_MODE[start.permission ?? "ask"] ?? "default",
    allowDangerouslySkipPermissions: true,
    canUseTool: async (toolName: string, toolInput: any, ctx: { signal?: AbortSignal; suggestions?: unknown[]; toolUseID?: string }) => {
      if (readOnly(start)) return { behavior: "deny", message: "This session answers from the evidence yardd supplies, without tools." };
      if (start.tools && isOwnTool(toolName)) return { behavior: "allow", updatedInput: toolInput };
      const requestId = nextId("claude");
      const wait = () =>
        new Promise<Answer>((resolve) => {
          waiting.set(requestId, resolve);
          ctx?.signal?.addEventListener("abort", () => resolve({ decision: "deny" }));
        }).finally(() => waiting.delete(requestId));
      if (toolName === ASK_TOOL) {
        emit(questionRequest(requestId, toolInput, ctx?.toolUseID));
        const { decision, answers } = await wait();
        if (decision === "deny") return { behavior: "deny", message: "The user chose not to answer these questions." };
        return { behavior: "allow", updatedInput: answeredInput(toolInput, answers) };
      }
      const d = describeTool(toolName, toolInput, cwd);
      emit({
        type: "approval_request",
        requestId,
        kind: d.kind === "command" ? "command" : EDIT_TOOLS.has(toolName) ? "edit" : "other",
        title: d.kind === "command" ? d.detail : `${d.title} ${d.detail}`.trim(),
        detail: typeof toolInput?.description === "string" ? toolInput.description : "",
      });
      const { decision } = await wait();
      if (decision === "deny") return { behavior: "deny", message: "Denied by the user." };
      if (decision === "allow_always" && ctx?.suggestions?.length) {
        return { behavior: "allow", updatedInput: toolInput, updatedPermissions: ctx.suggestions };
      }
      return { behavior: "allow", updatedInput: toolInput };
    },
  };
  Object.assign(options, agentToolsProfile(start));
  const scoped: ReturnType<typeof scopeProfile> = start.restricted ? {} : scopeProfile(start.mcp, start.tools ? SERVER : null);
  if (scoped.managedSettings) options.managedSettings = scoped.managedSettings;
  if (scoped.env) Object.assign(env, scoped.env);
  Object.assign(options, restrictedProfile(start));
  if (start.effort && efforts.includes(start.effort)) options.effort = start.effort;
  if (start.resume && !readOnly(start)) options.resume = start.resume;
  const design = start.design && !readOnly(start) ? createDesign() : null;
  if (design && start.design) {
    Object.assign(env, DESIGN_ENV);
    options.systemPrompt = { type: "preset", preset: "claude_code", append: designPrompt(start.design.frames) };
    options.allowedTools = [...((options.allowedTools as string[] | undefined) ?? []), ...DESIGN_TOOLS];
  }
  options.extraArgs = { "thinking-display": "summarized" };
  const claudeBin = Bun.which("claude");
  if (claudeBin) options.pathToClaudeCodeExecutable = claudeBin;

  q = query({ prompt: input() as any, options: options as any });
  apps = createApps(q);

  let openText: string | null = null;
  let openThinking: string | null = null;
  let resumeAt: number | null = null;
  const todos = new Map<string, unknown[]>();

  for await (const m of q as AsyncIterable<any>) {
    if (design) for (const line of design.message(m)) out(line);
    if (m.parent_tool_use_id) {
      for (const event of subagents.child(m)) emit(event);
      continue;
    }

    if (m.type === "stream_event") {
      const e = m.event;
      if (e?.type === "content_block_start" && e.content_block?.type === "text") openText = nextId("text");
      if (e?.type === "content_block_start" && e.content_block?.type === "thinking") openThinking = nextId("think");
      if (e?.type === "content_block_delta" && e.delta?.type === "thinking_delta" && e.delta.thinking) {
        openThinking ??= nextId("think");
        emit({ type: "reasoning_delta", itemId: openThinking, text: e.delta.thinking });
      }
      if (e?.type === "content_block_delta" && e.delta?.type === "text_delta") {
        openText ??= nextId("text");
        emit({ type: "assistant_delta", itemId: openText, text: e.delta.text });
      }
      continue;
    }

    if (m.type === "assistant") {
      for (const block of m.message?.content ?? []) {
        if (block.type === "thinking") {
          if (block.thinking || openThinking) emit({ type: "reasoning", itemId: openThinking ?? nextId("think"), text: block.thinking ?? "" });
          openThinking = null;
        } else if (block.type === "text") {
          emit({ type: "assistant_message", itemId: openText ?? nextId("text"), text: block.text });
          openText = null;
        } else if (block.type === "tool_use") {
          const d = describeTool(block.name, block.input, cwd);
          emit(toolStarted(block, cwd));
          apps?.started(block);
          if (block.name === "TodoWrite" && Array.isArray(block.input?.todos)) {
            todos.set(block.id, block.input.todos);
          }
          const patch = patchFor(block.name, block.input);
          if (patch) {
            emit({
              type: "file_change",
              itemId: `${block.id}-diff`,
              files: [{ path: d.detail, diff: patch, kind: block.name === "Write" ? "add" : "update" }],
            });
          }
        }
      }
      continue;
    }

    if (m.type === "user") {
      const content = m.message?.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block?.type !== "tool_result") continue;
        if (subagents.holds(block.tool_use_id)) continue;
        const plan = todos.get(block.tool_use_id);
        if (plan && !block.is_error) out({ type: "todo_plan", todos: plan });
        todos.delete(block.tool_use_id);
        const app = await apps?.completed(block, m.tool_use_result).catch(() => null);
        emit({
          type: "tool_completed",
          itemId: block.tool_use_id,
          ok: !block.is_error,
          output: short(resultText(block.content), 4000),
          ...(app ? { app } : {}),
        });
      }
      continue;
    }

    if (m.type === "system" && (m.subtype === "task_started" || m.subtype === "task_notification")) {
      for (const event of subagents.task(m)) emit(event);
      continue;
    }

    if (m.type === "system" && m.subtype === "init" && typeof m.session_id === "string") {
      out({ type: "session", claudeSessionId: m.session_id });
      continue;
    }

    if (m.type === "rate_limit_event") {
      const limit = m.rate_limit_info;
      usage = mergeUsage(usage, limit);
      if (limit?.status === "rejected" || limit?.rateLimitType === "five_hour") {
        resumeAt = fiveHourResumeAt(limit);
      }
      out({ type: "usage", usage });
      continue;
    }

    if (m.type === "result") {
      todos.clear();
      openText = null;
      openThinking = null;
      const ok = m.subtype === "success" && m.is_error !== true;
      if (!ok) emit({ type: "error", message: typeof m.result === "string" && m.result ? m.result : String(m.subtype) });
      const retry = !ok && resumeAt !== null ? { claudeResumeAt: resumeAt } : {};
      resumeAt = null;
      emit({ type: "turn_completed", status: ok ? "completed" : "failed", ...retry });
    }
  }
}

createInterface({ input: process.stdin })
  .on("line", async (line) => {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    try {
      switch (msg.type) {
        case "start":
          run(msg).then(
            () => process.exit(0),
            (error) => {
              emit({ type: "error", message: String(error?.message ?? error) });
              emit({ type: "turn_completed", status: "failed" });
              process.exit(1);
            },
          );
          break;
        case "user":
          userLines = userLines.then(async () => {
            const switchTo = modeFor(msg.permission, startMode, firstTurn);
            if (typeof msg.permission === "string" && msg.permission) firstTurn = false;
            if (switchTo) {
              try {
                await q?.setPermissionMode(switchTo as any);
              } catch (error: any) {
                emit({ type: "error", message: `Could not switch permission to ${msg.permission}: ${String(error?.message ?? error)}` });
                emit({ type: "turn_completed", status: "failed" });
                return;
              }
            }
            queue.push(userMessage(String(msg.text ?? ""), Array.isArray(msg.attachments) ? msg.attachments : []));
            wake?.();
          });
          break;
        case "set_model":
          await q?.setModel(msg.model);
          break;
        case "interrupt":
          await q?.interrupt();
          break;
        case "set_permission":
          await q?.setPermissionMode((PERMISSION_MODE[msg.permission] ?? "default") as any);
          break;
        case "permission":
          waiting.get(msg.requestId)?.({ decision: msg.decision as Decision, answers: msg.answers });
          break;
        case "mcp_reconnect":
          await q?.reconnectMcpServer(String(msg.server)).catch(() => {});
          break;
        case "mcp_call": {
          const ref = msg.ref;
          if (!apps) {
            out({ type: "reply", ref, error: "The session has not started yet." });
            break;
          }
          apps.call(String(msg.server), String(msg.tool), msg.arguments).then(
            (result) => out({ type: "reply", ref, result }),
            (error) => out({ type: "reply", ref, error: String(error?.message ?? error).slice(0, 1000) }),
          );
          break;
        }
      }
    } catch (error: any) {
      emit({ type: "error", message: String(error?.message ?? error) });
    }
  })
  .on("close", () => {
    closed = true;
    wake?.();
  });
