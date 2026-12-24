import { type ReactNode, useState } from "react";
import { AgentAvatar } from "@/entities/agent";
import { EngineIcon } from "@/entities/engine";
import { type ActivityItem, liveStatus, type Row, stepCountLabel, summarize, summaryNamesSteps, type WorkItem } from "@/entities/session";
import type { Item, ToolItem } from "@/shared/api";
import { duration } from "@/shared/lib";
import { CHEVRON_RIGHT, CopyBlock, Icon } from "@/shared/ui";
import { type ActivityActor, actorStyle, CHEVRON_DOWN, Disclosure, Elapsed } from "./activityPrimitives";
import { LifecyclePill, TanStackPartsDeck } from "./TanStackToolActivity";

function ActorMark({ actor, waiting }: { actor?: ActivityActor; waiting: boolean }) {
  if (actor?.kind === "agent") {
    return (
      <span className={`activity-actor${waiting ? " is-waiting" : ""}`} aria-hidden="true">
        <AgentAvatar agent={actor.agent} size="xs" busy={!waiting} still={waiting} />
      </span>
    );
  }
  if (actor?.kind === "engine") {
    return (
      <span className={`activity-actor activity-actor-engine${waiting ? " is-waiting" : ""}`} aria-hidden="true">
        <EngineIcon engine={actor.engine} size={14} />
      </span>
    );
  }
  return <span className={`activity-actor-dot${waiting ? " is-waiting" : ""}`} aria-hidden="true" />;
}

export function LiveActivity({
  entries,
  since,
  actor,
  render,
  sublabel,
  showWaitingRows = true,
}: {
  entries: ActivityItem[];
  since: number | null;
  actor?: ActivityActor;
  render?(item: Item): ReactNode;
  sublabel?: string;
  showWaitingRows?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const count = entries.length;
  const status = !count && sublabel ? { key: `sub-${sublabel}`, label: sublabel, category: "subagent" as const, waiting: false } : liveStatus(entries);
  const stepText = stepCountLabel(count);
  const expandable = count > 0;
  const waitingSteps = showWaitingRows ? entries.filter((e): e is ToolItem => e.kind === "tool" && e.asked === "waiting") : [];

  const ticker = (
    <>
      <ActorMark actor={actor} waiting={status.waiting} />
      <span key={status.key} className="activity-ticker">
        <span className={status.waiting ? "activity-ticker-text warn" : "activity-ticker-text shimmer-warm"}>{status.label}</span>
        {status.detail && <code className="activity-ticker-detail">{status.detail}</code>}
      </span>
    </>
  );

  return (
    <div className="working activity-live" role="status" style={actorStyle(actor)}>
      {expandable ? (
        <button type="button" className="fold-row activity-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {ticker}
          {stepText && <span className="tsai-badge">{stepText}</span>}
          {since != null && (
            <span className="activity-elapsed">
              <Elapsed since={since} />
            </span>
          )}
          <span className={`activity-chevron${open ? " open" : ""}`} aria-hidden="true">
            <Icon d={CHEVRON_DOWN} size={13} />
          </span>
        </button>
      ) : (
        <div className="fold-row fold-row-static activity-head">
          {ticker}
          {since != null && (
            <span className="activity-elapsed">
              <Elapsed since={since} />
            </span>
          )}
        </div>
      )}

      {!open && waitingSteps.length > 0 && (
        <div className="activity-waiting">
          <TanStackPartsDeck id="waiting-steps" entries={waitingSteps} running />
        </div>
      )}

      {expandable && (
        <Disclosure open={open}>
          <TanStackPartsDeck id="live-turn" entries={entries} running render={render} />
        </Disclosure>
      )}
    </div>
  );
}

export function StepRow({ entry }: { entry: WorkItem }) {
  return <TanStackPartsDeck id={entry.key} entries={[entry]} running={entry.kind === "tool" ? entry.state === "running" : entry.streaming} />;
}

export function SubagentRow({ entry, card = false }: { entry: ToolItem; card?: boolean }) {
  const [open, setOpen] = useState(false);

  if (!card) {
    return <TanStackPartsDeck id={entry.key} entries={[entry]} running={entry.state === "running"} />;
  }

  const steps = entry.steps ?? [];
  const expandable = steps.length > 0 || !!entry.output;
  const latest = steps[steps.length - 1];
  const parts = [
    entry.state === "running" ? "running" : entry.state === "failed" ? "failed" : "done",
    entry.state !== "running" && entry.ms != null ? duration(entry.ms) : null,
    steps.length ? stepCountLabel(steps.length) : null,
  ].filter(Boolean);
  const chevron = (
    <span className={`tool-chevron${open ? " open" : ""}${expandable ? "" : " hidden"}`} aria-hidden="true">
      <Icon d={CHEVRON_RIGHT} size={12} />
    </span>
  );
  const status = (
    <>
      {entry.state === "running" && <span className="step-spinner" aria-label="running" />}
      <span className={entry.state === "failed" ? "bad small" : "muted small"}>{parts.join(" · ")}</span>
    </>
  );
  const latestLine = entry.state === "running" && latest && !open ? <code>{latest.detail}</code> : null;

  return (
    <div className="tool agent subagent">
      <button type="button" className="btn-quiet tool-row subagent-head" aria-expanded={open} disabled={!expandable} onClick={() => setOpen(!open)}>
        {chevron}
        <span className="subagent-title">{entry.detail || "Agent"}</span>
        <span className="subagent-meta">
          {entry.agent && <span className="agent-type">{entry.agent}</span>}
          {status}
        </span>
        {latestLine && <span className="subagent-latest">{latestLine}</span>}
      </button>
      {expandable && (
        <Disclosure open={open}>
          <div className="agent-body">
            {steps.length > 0 && <TanStackPartsDeck id={`${entry.key}-steps`} entries={steps} running={entry.state === "running"} />}
            {entry.output && <CopyBlock text={entry.output} className="tool-output" label="Copy output" />}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

export function MateActivity({
  row,
  render,
  working = false,
  since = null,
  actor,
}: {
  row: Extract<Row, { type: "activity" }>;
  render(item: Item): ReactNode;
  working?: boolean;
  since?: number | null;
  actor?: ActivityActor;
}) {
  const [open, setOpen] = useState(false);

  if (row.live && working) {
    return <LiveActivity entries={row.entries} since={since} actor={actor} render={render} showWaitingRows={false} />;
  }

  const count = stepCountLabel(row.entries.length);
  return (
    <div className="work mate-activity" style={actorStyle(actor)}>
      <button type="button" className="fold-row work-toggle tsai-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="activity-head-label">Activity</span>
        {count && <span className="tsai-badge">{count}</span>}
        {row.ms != null && <span className="activity-elapsed">{duration(row.ms)}</span>}
        {row.failed && <LifecyclePill state="failed" label="Failed step" />}
        <span className={`activity-chevron${open ? " open" : ""}`} aria-hidden="true">
          <Icon d={CHEVRON_DOWN} size={13} />
        </span>
      </button>
      <Disclosure open={open}>
        <TanStackPartsDeck id={row.key} entries={row.entries} render={render} />
      </Disclosure>
    </div>
  );
}

export function WorkGroup({
  entries,
  live,
  working = false,
  since = null,
  actor,
}: {
  entries: WorkItem[];
  live: boolean;
  working?: boolean;
  since?: number | null;
  actor?: ActivityActor;
}) {
  const [open, setOpen] = useState(false);

  if (live && working) {
    return <LiveActivity entries={entries} since={since} actor={actor} />;
  }

  if (entries.length === 1) {
    return <StepRow entry={entries[0]} />;
  }

  if (live && !open) {
    return (
      <div className="work">
        <button type="button" className="fold-row work-more" aria-expanded={false} onClick={() => setOpen(true)}>
          <span>
            {entries.length - 1} earlier {entries.length === 2 ? "step" : "steps"}
          </span>
          <span className="activity-chevron" aria-hidden="true">
            <Icon d={CHEVRON_DOWN} size={12} />
          </span>
        </button>
        <StepRow entry={entries[entries.length - 1]} />
      </div>
    );
  }

  const summary = summarize(entries) || "Worked";
  const count = !summaryNamesSteps(summary) ? stepCountLabel(entries.length) : "";

  return (
    <div className="work">
      <button type="button" className="fold-row work-toggle tsai-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{summary}</span>
        {count && <span className="tsai-badge">{count}</span>}
        <span className={`activity-chevron${open ? " open" : ""}`} aria-hidden="true">
          <Icon d={CHEVRON_DOWN} size={13} />
        </span>
      </button>
      <Disclosure open={open}>
        <TanStackPartsDeck id={entries[0].key} entries={entries} />
      </Disclosure>
    </div>
  );
}

export function TurnFold({ row, render, actor }: { row: Extract<Row, { type: "fold" }>; render(item: Item): ReactNode; actor?: ActivityActor }) {
  const [open, setOpen] = useState(false);
  const verb = row.status === "interrupted" ? "Stopped after" : "Worked for";
  const label = row.ms != null ? `${verb} ${duration(row.ms)}` : row.status === "interrupted" ? "Stopped" : "Worked";
  const count = row.steps > 0 && !summaryNamesSteps(row.summary) ? stepCountLabel(row.steps) : "";

  if (row.inline) {
    return (
      <div className="fold" style={actorStyle(actor)}>
        <div className="fold-row fold-row-static tsai-head">
          <span className="activity-head-label">{label}</span>
          {count && <span className="tsai-badge">{count}</span>}
          {row.summary && <span className="muted">· {row.summary}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className="fold" style={actorStyle(actor)}>
      <button type="button" className="fold-row tsai-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="activity-head-label">{label}</span>
        {count && <span className="tsai-badge">{count}</span>}
        {row.summary && <span className="muted fold-summary">· {row.summary}</span>}
        <span className={`activity-chevron${open ? " open" : ""}`} aria-hidden="true">
          <Icon d={CHEVRON_DOWN} size={13} />
        </span>
      </button>
      <Disclosure open={open}>
        <div className="fold-body">
          {row.rows.map((r) =>
            r.type === "work" ? (
              <TanStackPartsDeck key={r.key} id={r.key} entries={r.entries} render={render} />
            ) : (
              <ActivityRow key={r.key} row={r} render={render} actor={actor} />
            ),
          )}
        </div>
      </Disclosure>
    </div>
  );
}

export function ActivityRow({
  row,
  render,
  widget,
  working = false,
  since = null,
  actor,
}: {
  row: Row;
  render(item: Item): ReactNode;
  widget?(tool: ToolItem): ReactNode;
  working?: boolean;
  since?: number | null;
  actor?: ActivityActor;
}) {
  if (row.type === "item") return <>{render(row.item)}</>;
  if (row.type === "artifacts") return null;
  if (row.type === "activity") return <MateActivity row={row} render={render} working={working && !!row.live} since={since} actor={actor} />;
  if (row.type === "work") return <WorkGroup entries={row.entries} live={row.live} working={working && row.live} since={since} actor={actor} />;
  if (row.type === "widget") return <>{widget?.(row.tool) ?? null}</>;
  if (row.type === "stopped") return <div className="stopped-mark muted">{row.ms != null ? `Stopped after ${duration(row.ms)}` : "Stopped"}</div>;
  return <TurnFold row={row} render={render} actor={actor} />;
}
