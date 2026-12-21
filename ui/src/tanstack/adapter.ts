// Translates Switchyard/Crew's normalized thread items (tools, thinking,
// nested subagents, file diffs) into real TanStack AI `UIMessage`,
// `ToolCallPart`, `ToolResultPart`, `SubagentHandle`, and `ChatUIHost` shapes
// consumed by `@tanstack/ai-react/ui`'s `createChatUI`.
import type {
  ActivityPart,
  MessagePart,
  SubagentHandle,
  SubagentStatus,
  ToolCallPart,
  ToolCallState,
  ToolResultPart,
  UIMessage,
} from "@tanstack/ai-client";
import type { ChatUIHost } from "@tanstack/ai-react/ui";
import type { ToolItem } from "../protocol";
import { didNotRun, stepCategory, type ActivityItem, type StepCategory } from "../thread";

export interface YardToolMetadata {
  tool: ToolItem;
  category: StepCategory;
}

export interface YardSubagentMetadata {
  tool: ToolItem;
  agentType?: string;
  ms?: number;
  stepCount: number;
  output?: string;
}

export function toToolCallState(entry: ToolItem): ToolCallState {
  if (entry.asked === "waiting") return "approval-requested";
  if (didNotRun(entry)) return "error";
  if (entry.state === "running") return "input-streaming";
  if (entry.state === "failed") return "error";
  return "complete";
}

function toSubagentStatus(entry: ToolItem): SubagentStatus {
  if (entry.state === "running") return "running";
  if (entry.state === "failed") return "error";
  return "complete";
}

function toolToSubagentHandle(entry: ToolItem): SubagentHandle {
  const steps = entry.steps ?? [];
  const childMessages = steps.length > 0 ? [entriesToUIMessage(`${entry.key}-steps`, steps)] : [];
  const metadata: YardSubagentMetadata = {
    tool: entry,
    agentType: entry.agent,
    ms: entry.ms,
    stepCount: steps.length,
    output: entry.output,
  };
  return {
    id: entry.itemId || entry.key,
    name: "subagent",
    description: entry.detail || entry.title || "Subagent",
    status: toSubagentStatus(entry),
    messages: childMessages,
    metadata: metadata as unknown as Record<string, unknown>,
  };
}

/** Converts Switchyard activity entries into one TanStack AI `UIMessage` whose
 *  parts are paired by `selectMessageUI` (`tool-call` + `tool-result`,
 *  `thinking`, `subagent`, and `activity` for diffs). */
export function entriesToUIMessage(id: string, entries: ActivityItem[]): UIMessage {
  const parts: Array<MessagePart> = [];
  for (const entry of entries) {
    if (entry.kind === "reasoning") {
      // Carry streaming flag via an activity wrapper when still streaming so
      // `ThinkingPart` can stay open while streaming and collapse on finish.
      const part: ActivityPart = {
        type: "activity",
        activityType: "reasoning",
        content: { text: entry.text, streaming: entry.streaming, key: entry.key },
      };
      parts.push(part);
      continue;
    }

    if (entry.kind === "diff") {
      const part: ActivityPart = {
        type: "activity",
        activityType: "diff",
        content: entry,
      };
      parts.push(part);
      continue;
    }

    if (entry.agent || entry.steps?.length) {
      parts.push({
        type: "subagent",
        subagent: toolToSubagentHandle(entry),
      });
      continue;
    }

    const category = stepCategory(entry);
    const callId = entry.itemId || entry.key;
    const callPart: ToolCallPart = {
      type: "tool-call",
      id: callId,
      name: category,
      arguments: entry.input != null ? JSON.stringify(entry.input) : entry.detail,
      input: entry.input ?? (entry.detail ? { detail: entry.detail } : undefined),
      state: toToolCallState(entry),
      output: entry.output,
      metadata: { tool: entry, category } satisfies YardToolMetadata,
    };
    parts.push(callPart);

    if (entry.state !== "running" || didNotRun(entry)) {
      const resultPart: ToolResultPart = {
        type: "tool-result",
        id: `${callId}-result`,
        name: category,
        toolCallId: callId,
        content: entry.output ?? "",
        state: entry.state === "failed" || didNotRun(entry) ? "error" : "complete",
        outcome: entry.asked === "denied" ? "denied" : entry.asked === "unanswered" ? "cancelled" : undefined,
        error: entry.state === "failed" ? (entry.output || "Failed") : undefined,
      };
      parts.push(resultPart);
    }
  }

  return {
    id,
    role: "assistant",
    parts,
  };
}

const noop = () => {};
const noopAsync = async () => {};

/** Builds a `ChatUIHost` snapshot for `@tanstack/ai-react/ui`'s `<UI.Chat />`. */
export function buildChatUIHost(id: string, entries: ActivityItem[], running: boolean): ChatUIHost {
  const message = entriesToUIMessage(id, entries);
  const subagents: Array<SubagentHandle> = [];
  for (const part of message.parts) {
    if (part.type === "subagent") subagents.push(part.subagent);
  }
  return {
    messages: entries.length ? [message] : [],
    sendMessage: noopAsync,
    append: noopAsync,
    addToolResult: noopAsync,
    addToolApprovalResponse: noopAsync,
    reload: noopAsync,
    stop: noop,
    clear: noop,
    setMessages: noop,
    isLoading: running,
    status: running ? "streaming" : "ready",
    error: undefined,
    connectionStatus: "connected",
    sessionGenerating: running,
    isSubscribed: true,
    interrupts: [],
    resolveInterrupt: noopAsync,
    resolveInterrupts: noopAsync,
    queue: [],
    cancelQueued: noop,
    subagents,
  } as unknown as ChatUIHost;
}
