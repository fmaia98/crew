import { useMemo, useState } from "react";
import { type CardStatus, cardStatus, runOutcome, runSummary, runsOf, scheduleParts, stripRuns } from "@/entities/automation";
import { type Actions, hostName, hostOnline, type State } from "@/entities/yard";
import type { Automation } from "@/shared/api";
import { CLOCK, Cloud, Icon } from "@/shared/ui";
import { Mark, RunList } from "./RunList";

const STRIP = 10;
const PLAY = "M7 5v14l11-7Z";
const PENCIL = "M4 20h4L19 9l-4-4L4 16ZM13.5 6.5l4 4";
const LIST = "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01";

const STATUS_MARK: Record<CardStatus["tone"], string> = { live: "working", approval: "approval", ok: "done", bad: "failed", warn: "skipped", quiet: "idle" };

export function AutomationCard({ state, actions, host, a, now }: { state: State; actions: Actions; host: string; a: Automation; now: number }) {
  const online = hostOnline(state, host);
  const runs = useMemo(() => runsOf(state.sessions, host, a.id), [state.sessions, host, a.id]);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const status = cardStatus(a, runs, now);
  const run = async () => {
    setStarting(true);
    setMessage(null);
    const r = await actions.runAutomation(host, a.id);
    setStarting(false);
    if (r.error) setMessage(r.error);
  };
  const reason = status.runId === null && (status.tone === "warn" || status.tone === "bad");
  const statusClass = `automation-status status-${status.tone}${reason ? " automation-reason" : ""}`;
  const statusBody = (
    <>
      <Mark kind={STATUS_MARK[status.tone]} />
      <span className="automation-status-text">{status.text}</span>
    </>
  );
  const [schedule, next] = scheduleParts(a, now);
  return (
    <section className="automation" aria-label={a.name}>
      <div className="automation-head">
        <Icon d={CLOCK} size={16} />
        <strong className="automation-name" title={a.name}>
          {a.name}
        </strong>
        {host !== "local" && <Cloud size={13} label={`Runs on ${hostName(state, host)}`} />}
        <span className="spacer" />
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={a.enabled}
          aria-label={`Enabled: ${a.name}`}
          title={a.enabled ? "On: runs on its schedule" : "Off: runs only with Run now"}
          disabled={!online}
          onClick={() => void actions.saveAutomation(host, { id: a.id, enabled: !a.enabled })}
        >
          <span className="switch-knob" />
        </button>
      </div>
      <div className="automation-when automation-when-split muted small" title={`${schedule} · ${next}`}>
        <span className="automation-when-schedule">{schedule}</span>
        <span className="automation-when-next">{` · ${next}`}</span>
      </div>
      {status.runId ? (
        <button
          type="button"
          className={`btn-quiet ${statusClass}`}
          title={`${status.title}. Open it`}
          onClick={() => actions.go({ page: "session", id: status.runId! })}
        >
          {statusBody}
        </button>
      ) : (
        <div className={statusClass} title={status.title}>
          {statusBody}
        </div>
      )}
      {message && (
        <div className="small automation-reason automation-message" role="status">
          {message}
        </div>
      )}
      <div className="automation-foot">
        <div className="automation-strip" role="group" aria-label={`Recent runs of ${a.name}, newest last`}>
          {stripRuns(runs, STRIP).map((r) => {
            const summary = runSummary(r, now, a.name);
            return (
              <button
                type="button"
                key={r.id}
                className="btn-icon run-mark"
                aria-label={`Open run ${summary}`}
                title={summary}
                onClick={() => actions.go({ page: "session", id: r.id })}
              >
                <Mark kind={runOutcome(r)} />
              </button>
            );
          })}
        </div>
        <span className="spacer" />
        {runs.length > 0 && (
          <button
            type="button"
            className="btn-icon"
            aria-label={`Runs: ${a.name}`}
            aria-expanded={open}
            title={open ? "Hide the runs" : `All ${runs.length} runs, to open or pin one`}
            onClick={() => setOpen(!open)}
          >
            <Icon d={LIST} size={14} />
          </button>
        )}
        <button
          type="button"
          className="btn-icon"
          aria-label={`Run now: ${a.name}`}
          title={starting ? "Starting" : "Run now"}
          disabled={!online || starting}
          onClick={run}
        >
          <Icon d={PLAY} size={14} />
        </button>
        <button
          type="button"
          className="btn-icon"
          aria-label={`Edit: ${a.name}`}
          title="Edit"
          disabled={!online}
          onClick={() => actions.go({ page: "automation", host, id: a.id })}
        >
          <Icon d={PENCIL} size={14} />
        </button>
      </div>
      {open && runs.length > 0 && <RunList name={a.name} runs={runs} state={state} actions={actions} now={now} />}
    </section>
  );
}
