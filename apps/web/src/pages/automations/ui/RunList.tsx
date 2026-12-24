import { useRef, useState } from "react";
import { RUN_LABEL, type RunOutcome, runLabel, runOutcome, runTook } from "@/entities/automation";
import { type Actions, hostName, hostOnline, type State } from "@/entities/yard";
import { SessionLinkMenu } from "@/features/session-links";
import { hostOf, type SessionMeta } from "@/shared/api";
import { duration } from "@/shared/lib";
import { AnchoredPopover, Icon, MORE, PIN } from "@/shared/ui";

export function Mark({ kind }: { kind: RunOutcome | string }) {
  return (
    <span className={`mark mark-${kind}`} aria-hidden="true">
      {kind === "approval" && <span className="mark-bang">!</span>}
    </span>
  );
}

export function RunList({ name, runs, state, actions, now }: { name: string; runs: SessionMeta[]; state: State; actions: Actions; now: number }) {
  return (
    <ul className="automation-runs" aria-label="Runs, newest first">
      {runs.map((run) => (
        <RunRow key={run.id} run={run} name={name} state={state} actions={actions} now={now} />
      ))}
    </ul>
  );
}

function RunRow({ run, name, state, actions, now }: { run: SessionMeta; name: string; state: State; actions: Actions; now: number }) {
  const outcome = runOutcome(run);
  const when = runLabel(run, name, now);
  const online = hostOnline(state, hostOf(run));
  const more = useRef<HTMLButtonElement>(null);
  const [links, setLinks] = useState(false);
  const close = () => setLinks(false);
  return (
    <li
      className="automation-run-item"
      onContextMenu={(event) => {
        event.preventDefault();
        setLinks(true);
      }}
    >
      <button type="button" className="btn-quiet automation-run" title={run.title} onClick={() => actions.go({ page: "session", id: run.id })}>
        <Mark kind={outcome} />
        <span className="automation-run-when">{when}</span>
        <span className={`automation-run-outcome run-${outcome}`}>{RUN_LABEL[outcome]}</span>
        <span className="automation-run-time">{duration(runTook(run, now))}</span>
      </button>
      <button
        type="button"
        className="btn-icon automation-pin"
        aria-label={run.pinned ? `Run ${when} is pinned` : `Pin run ${when}`}
        title={run.pinned ? "Pinned: it is in the sidebar" : "Pin: bring it back to the sidebar"}
        disabled={!!run.pinned || !online}
        onClick={() => actions.setPinned(run.id, true)}
      >
        <Icon d={PIN} size={13} />
      </button>
      <button
        type="button"
        ref={more}
        className="btn-icon automation-run-actions"
        aria-label={`Linked sessions for run ${when}`}
        title="Linked sessions"
        aria-haspopup="dialog"
        aria-expanded={links}
        onClick={() => setLinks(!links)}
      >
        <Icon d={MORE} size={15} />
      </button>
      {links && (
        <AnchoredPopover anchor={more} label="Linked sessions" variant="run-links-menu" onClose={close}>
          <div role="menu" aria-label="Linked sessions">
            <SessionLinkMenu session={run} sessions={state.sessions} actions={actions} online={online} close={close} hostName={(id) => hostName(state, id)} />
          </div>
        </AnchoredPopover>
      )}
    </li>
  );
}
