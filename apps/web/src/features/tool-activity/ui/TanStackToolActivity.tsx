import { type ActivityProps, createChatUI, type SubagentProps, type ToolProps } from "@tanstack/ai-react/ui";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { Markdown } from "@/entities/message";
import { type ActivityItem, didNotRun, type StepCategory, stepCommand, stepCountLabel, thoughtLine, toolLabel } from "@/entities/session";
import type { Item } from "@/shared/api";
import { duration } from "@/shared/lib";
import { CHEVRON_RIGHT, CopyBlock, CopyButton, Icon } from "@/shared/ui";
import { buildChatUIHost, type YardSubagentMetadata, type YardToolMetadata } from "../lib/adapter";
import { CHECK_PATH, CROSS_PATH, Disclosure, StepIcon } from "./activityPrimitives";

const RenderItemContext = createContext<((item: Item) => ReactNode) | undefined>(undefined);

export function LifecyclePill({ state, label }: { state: "running" | "ok" | "failed" | "waiting" | "skipped"; label: string }) {
  return (
    <span className={`tsai-pill tsai-pill-${state}`}>
      {state === "running" && <span className="tsai-pill-dot" aria-hidden="true" />}
      {state === "ok" && <Icon d={CHECK_PATH} size={10} width={2.4} />}
      {state === "failed" && <Icon d={CROSS_PATH} size={10} width={2.4} />}
      <span>{label}</span>
    </span>
  );
}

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
        <button type="button" className="btn-quiet tool-row tsai-card-head" aria-expanded={open} disabled={!expandable} onClick={() => setOpen(!open)}>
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
        <span className={`tool-label tsai-card-title${data.streaming ? " shimmer-warm" : ""}`}>{data.streaming ? "Thinking" : "Thought"}</span>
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

function TanStackDiffActivity({ part }: ActivityProps<any, any>) {
  const render = useContext(RenderItemContext);
  const item = part.content as Item;
  return <div className="step-diff">{render?.(item)}</div>;
}

function TanStackSubagentCard({ subagent, Parts }: SubagentProps<any, any>) {
  const [open, setOpen] = useState(false);
  const meta = subagent.metadata as unknown as YardSubagentMetadata | undefined;
  const stepCount = meta?.stepCount ?? 0;
  const output = meta?.output;
  const expandable = stepCount > 0 || !!output;
  const state: "running" | "ok" | "failed" = subagent.status === "running" ? "running" : subagent.status === "error" ? "failed" : "ok";
  const statusLabel = [
    state === "running" ? "Running" : state === "failed" ? "failed" : "Done",
    state !== "running" && meta?.ms != null ? duration(meta.ms) : null,
    stepCount ? stepCountLabel(stepCount) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`tool agent tsai-card tsai-subagent tsai-card-${state}`}>
      <button type="button" className="btn-quiet tool-row tsai-card-head" aria-expanded={open} disabled={!expandable} onClick={() => setOpen(!open)}>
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
