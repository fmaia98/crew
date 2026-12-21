// TanStack AI (`@tanstack/ai-react/ui`) tool-calling card deck.
// Built on `createChatUI` so tool calls, streaming thinking blocks, nested
// subagents, and diff activities render through TanStack AI's typed, memoized
// part dispatch (`toolsComponents`, `subagentsComponents`, `activitiesComponents`).
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createChatUI, type ActivityProps, type SubagentProps, type ToolProps } from "@tanstack/ai-react/ui";
import type { Item } from "../protocol";
import {
  didNotRun,
  duration,
  stepCommand,
  stepCountLabel,
  thoughtLine,
  toolLabel,
  type ActivityItem,
  type StepCategory,
} from "../thread";
import { CopyButton } from "../CopyButton";
import { CHEVRON_RIGHT, CopyBlock, Icon, Markdown } from "../App";
import { CHECK_PATH, CROSS_PATH, Disclosure, StepIcon } from "../activityPrimitives";
import { buildChatUIHost, type YardSubagentMetadata, type YardToolMetadata } from "./adapter";

const RenderItemContext = createContext<((item: Item) => ReactNode) | undefined>(undefined);

/** Shared status pill used by TanStack AI tool cards, subagents, and headers. */
export function LifecyclePill({
  state,
  label,
}: {
  state: "running" | "ok" | "failed" | "waiting" | "skipped";
  label: string;
}) {
  return (
    <span className={`tsai-pill tsai-pill-${state}`}>
      {state === "running" && <span className="tsai-pill-dot" aria-hidden="true" />}
      {state === "ok" && <Icon d={CHECK_PATH} size={10} width={2.4} />}
      {state === "failed" && <Icon d={CROSS_PATH} size={10} width={2.4} />}
      <span>{label}</span>
    </span>
  );
}

/** Reusable TanStack AI tool card registered in `createChatUI`'s
 *  `toolsComponents` map (shared across command, read, edit, search, board,
 *  context, and other tool kinds). */
function TanStackToolCard({ part, result }: ToolProps<any, any>) {
  const [open, setOpen] = useState(false);
  const meta = part.metadata as YardToolMetadata | undefined;
  const entry = meta?.tool;
  const category: StepCategory = meta?.category ?? "other";

  if (!entry) return null;

  const expandable = entry.input != null || !!entry.output;
  const command = stepCommand(entry);
  const skipped = didNotRun(entry);
  const waiting = part.state === "approval-requested" || entry.asked === "waiting";
  const visualState: "running" | "ok" | "failed" | "waiting" | "skipped" = waiting
    ? "waiting"
    : skipped
      ? "skipped"
      : part.state === "input-streaming" || part.state === "awaiting-input" || entry.state === "running"
        ? "running"
        : part.state === "error" || result?.state === "error" || entry.state === "failed"
          ? "failed"
          : "ok";

  const statusLabel =
    visualState === "running"
      ? "Running"
      : visualState === "waiting"
        ? "waiting"
        : visualState === "skipped"
          ? entry.asked === "denied"
            ? "denied"
            : "not answered"
          : visualState === "failed"
            ? "failed"
            : entry.ms != null
              ? duration(entry.ms)
              : "Done";

  const verb = toolLabel(entry);

  return (
    <div className={`tool tsai-card tsai-card-${visualState}`}>
      <div className="tool-line tsai-card-line">
        <button
          type="button"
          className="btn-quiet tool-row tsai-card-head"
          aria-expanded={open}
          disabled={!expandable}
          onClick={() => setOpen(!open)}
        >
          <StepIcon category={category} state={visualState} />
          <span className="tool-label tsai-card-title">{verb}</span>
          {entry.detail && (
            <code className={category === "command" ? "tsai-code tsai-code-cmd" : "tsai-code"}>
              {category === "command" ? `$ ${entry.detail}` : entry.detail}
            </code>
          )}
          <span className="tsai-card-right">
            <LifecyclePill state={visualState} label={statusLabel} />
            {expandable && (
              <span className={`tool-chevron step-chevron${open ? " open" : ""}`} aria-hidden="true">
                <Icon d={CHEVRON_RIGHT} size={12} />
              </span>
            )}
          </span>
        </button>
        {command && <CopyButton text={command} label="Copy command" />}
      </div>
      {expandable && (
        <Disclosure open={open}>
          <div className="tsai-card-body">
            {entry.input != null && (
              <div className="tsai-io-section">
                <span className="tsai-io-label">Input</span>
                <CopyBlock text={JSON.stringify(entry.input, null, 2)} className="tool-output" label="Copy input" />
              </div>
            )}
            {entry.output && (
              <div className="tsai-io-section">
                <span className="tsai-io-label">Output</span>
                <CopyBlock text={entry.output} className="tool-output" label="Copy output" />
              </div>
            )}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

/** TanStack AI reasoning/thinking part: stays open while streaming and
 *  automatically collapses when thinking finishes (matching TanStack AI's
 *  `ThinkingPart` lifecycle, styled on Crew's design tokens). */
function TanStackReasoningCard({ part }: ActivityProps<any, any>) {
  const data = part.content as { text: string; streaming: boolean; key: string };
  const [open, setOpen] = useState(data.streaming);

  useEffect(() => {
    if (!data.streaming) setOpen(false);
  }, [data.streaming]);

  const line = thoughtLine(data.text);
  const state = data.streaming ? "running" : "ok";

  return (
    <div className={`tool tsai-card tsai-card-thought tsai-card-${state}`}>
      <button type="button" className="btn-quiet tool-row tsai-card-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <StepIcon category="thought" state={state} />
        <span className={`tool-label tsai-card-title${data.streaming ? " shimmer-warm" : ""}`}>
          {data.streaming ? "Thinking" : "Thought"}
        </span>
        {line && <span className="thought-line">{line}</span>}
        <span className="tsai-card-right">
          <LifecyclePill state={state} label={data.streaming ? "Streaming" : "Done"} />
          <span className={`tool-chevron step-chevron${open ? " open" : ""}`} aria-hidden="true">
            <Icon d={CHEVRON_RIGHT} size={12} />
          </span>
        </span>
      </button>
      <Disclosure open={open}>
        <div className="thought tsai-thought-body">
          <Markdown text={data.text} />
        </div>
      </Disclosure>
    </div>
  );
}

/** TanStack AI diff activity renderer (for Mate activity drawers). */
function TanStackDiffActivity({ part }: ActivityProps<any, any>) {
  const render = useContext(RenderItemContext);
  const item = part.content as Item;
  return <div className="step-diff">{render?.(item)}</div>;
}

/** TanStack AI `SubagentProps` card: renders the subagent header pill and
 *  recursively mounts TanStack AI's `<Parts />` slot for nested tool calls. */
function TanStackSubagentCard({ subagent, Parts }: SubagentProps<any, any>) {
  const [open, setOpen] = useState(false);
  const meta = subagent.metadata as unknown as YardSubagentMetadata | undefined;
  const stepCount = meta?.stepCount ?? 0;
  const output = meta?.output;
  const expandable = stepCount > 0 || !!output;
  const state: "running" | "ok" | "failed" =
    subagent.status === "running" ? "running" : subagent.status === "error" ? "failed" : "ok";
  const statusLabel = [
    state === "running" ? "Running" : state === "failed" ? "failed" : "Done",
    state !== "running" && meta?.ms != null ? duration(meta.ms) : null,
    stepCount ? stepCountLabel(stepCount) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`tool agent tsai-card tsai-subagent tsai-card-${state}`}>
      <button
        type="button"
        className="btn-quiet tool-row tsai-card-head"
        aria-expanded={open}
        disabled={!expandable}
        onClick={() => setOpen(!open)}
      >
        <StepIcon category="subagent" state={state} />
        <span className={`tool-label tsai-card-title${state === "running" ? " shimmer-warm" : ""}`}>Mate</span>
        {subagent.description && <span className="agent-what">{subagent.description}</span>}
        {meta?.agentType && <span className="agent-type">{meta.agentType}</span>}
        <span className="tsai-card-right">
          <LifecyclePill state={state} label={statusLabel} />
          {expandable && (
            <span className={`tool-chevron step-chevron${open ? " open" : ""}`} aria-hidden="true">
              <Icon d={CHEVRON_RIGHT} size={12} />
            </span>
          )}
        </span>
      </button>
      {expandable && (
        <Disclosure open={open}>
          <div className="tsai-subagent-body">
            {stepCount > 0 && (
              <div className="tsai-parts-list">
                <Parts />
              </div>
            )}
            {output && <CopyBlock text={output} className="tool-output" label="Copy output" />}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

/** Module-scoped TanStack AI UI kit created via `@tanstack/ai-react/ui`'s
 *  `createChatUI`, binding typed tool, thinking, subagent, and diff widgets. */
const TanStackUI = createChatUI(undefined as any, {
  components: {
    layout: ({ Messages }) => (
      <div className="tsai-deck">
        <Messages />
      </div>
    ),
    message: ({ Parts }) => (
      <div className="tsai-parts-list">
        <Parts />
      </div>
    ),
  },
  partsComponents: {
    fallback: () => null,
  },
  toolsComponents: {
    command: TanStackToolCard,
    read: TanStackToolCard,
    edit: TanStackToolCard,
    search: TanStackToolCard,
    board: TanStackToolCard,
    context: TanStackToolCard,
    other: TanStackToolCard,
  },
  activitiesComponents: {
    reasoning: TanStackReasoningCard,
    diff: TanStackDiffActivity,
  },
  subagentsComponents: {
    subagent: TanStackSubagentCard,
  },
});

/** Renders any list of Switchyard `ActivityItem`s through TanStack AI's
 *  `createChatUI` engine. */
export function TanStackPartsDeck({
  id,
  entries,
  running = false,
  render,
}: {
  id: string;
  entries: ActivityItem[];
  running?: boolean;
  render?(item: Item): ReactNode;
}) {
  const host = useMemo(() => buildChatUIHost(id, entries, running), [id, entries, running]);
  return (
    <RenderItemContext.Provider value={render}>
      <TanStackUI.Chat chat={host} />
    </RenderItemContext.Provider>
  );
}
