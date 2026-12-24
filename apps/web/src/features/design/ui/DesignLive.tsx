import { useEffect, useState } from "react";
import { designProgress, type Slot } from "@/entities/design";
import { accountName, accountOf, EngineIcon } from "@/entities/engine";
import type { Actions, State } from "@/entities/yard";
import { type DesignState, hostOf, type SessionMeta } from "@/shared/api";
import { accountFacts, continueOn, limitTitle } from "../lib/accountFacts";
import { useDesignAccounts } from "../model/useDesignAccounts";

function Thumb({ child, slot, actions }: { child: SessionMeta; slot: Slot; actions: Actions }) {
  const [html, setHtml] = useState<string | null>(null);
  const version = slot.round === 0 ? (child.design?.ready ?? []).join() + child.updatedAt : String(slot.round);
  useEffect(() => {
    if (slot.round === null) return setHtml(null);
    let live = true;
    void actions.designFrame(child.id, slot.round, slot.name).then((r) => live && setHtml("html" in r ? r.html : null));
    return () => {
      live = false;
    };
  }, [child.id, slot.name, slot.round, version]);
  const phone = slot.name.includes("iphone");
  return (
    <figure className={`design-thumb ${phone ? "phone" : ""} ${slot.state}`}>
      <div className="design-thumb-box">
        {html != null ? (
          <iframe title={slot.label} sandbox="" referrerPolicy="no-referrer" srcDoc={html} tabIndex={-1} aria-hidden="true" />
        ) : slot.state === "drafting" ? (
          <span className="design-spin" aria-hidden="true" />
        ) : null}
      </div>
      <figcaption className="muted small">{slot.label}</figcaption>
    </figure>
  );
}

function OutOfUsage({
  child,
  account,
  progress,
  state,
  actions,
}: {
  child: SessionMeta;
  account: string;
  progress: ReturnType<typeof designProgress>;
  state: State;
  actions: Actions;
}) {
  const limit = child.design!.limit!;
  const accounts = useDesignAccounts(child.id, actions);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const to = accounts.rows ? continueOn(accounts.rows, accountOf(child)) : null;
  const facts = to ? accountFacts(to.account, state.engines[hostOf(child)], state.usage[hostOf(child)] ?? {}, Date.now()) : null;
  const go = async () => {
    if (!to) return;
    setBusy(true);
    setError(null);
    const r = await actions.continueDesign(child.id, to.account);
    setBusy(false);
    if ("error" in r) setError(r.error);
  };
  const missing = progress.slots.filter((s) => s.state !== "ready").map((s) => s.label.replace(" · ", " "));
  return (
    <div className="design-limit" role="alert">
      <strong>{limitTitle(account, limit)}</strong>
      {progress.total > 0 && (
        <span className="small">
          Paused at {progress.done} of {progress.total} frames.
          {missing.length > 0 && ` ${missing.join(", ")} ${missing.length === 1 ? "was" : "were"} not started.`}
        </span>
      )}
      {waiting ? (
        <span className="small">Waiting for the reset. Message Claude after it to go on here.</span>
      ) : (
        <div className="design-limit-actions">
          {to && (
            <button type="button" className="btn-primary btn-claude" disabled={busy} onClick={() => void go()}>
              {busy ? "Starting…" : `Continue on ${to.name}`}
            </button>
          )}
          {to && facts && (
            <span className="muted small">
              {[to.name, facts.plan, ...facts.meters.filter((m) => m.label === "5h").map((m) => `5h ${m.left}% left`)].filter(Boolean).join(" · ")}
            </span>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => setWaiting(true)}>
            Wait for reset
          </button>
        </div>
      )}
      {to && !waiting && (
        <span className="muted small">
          Starts a new design sub-session on {to.name} with the brief and the frames so far. Claude Design starts a new project in {to.name}'s claude.ai;{" "}
          {account}'s stays where it is.
        </span>
      )}
      {accounts.rows && !to && !waiting && <span className="muted small">No other Claude account here can design. Wait for the reset.</span>}
      {error && <span className="small error-line">{error}</span>}
    </div>
  );
}

export function DesignLive({ child, state, actions }: { child: SessionMeta; state: State; actions: Actions }) {
  const d: DesignState = child.design ?? { rounds: [] };
  const running = child.status === "running";
  const p = designProgress(d, running);
  const account = accountName(state.accounts[hostOf(child)], "claude", accountOf(child));
  const open = () => actions.go({ page: "session", id: child.id });
  const headline = running
    ? p.round
      ? `Revising, round ${p.round + 1}…`
      : d.directions
        ? `Drafting ${d.directions === 1 ? "1 direction" : `${d.directions} directions`}…`
        : "Designing…"
    : d.limit
      ? "Out of usage"
      : child.status === "error"
        ? "Stopped"
        : p.round
          ? `Round ${p.round} ready`
          : "No frames yet";
  return (
    <div className={`connect design-live ${d.limit && !running && !d.continuedIn ? "limited" : ""}`} role="group" aria-label={`Design: ${child.title}`}>
      <div className="design-live-head">
        <EngineIcon engine="claude" size={16} />
        <strong className="design-live-title">{child.title}</strong>
        <span className="design-badge">design</span>
        <span className="muted small">Claude · Opus 5.5 · {account}</span>
        <span className="spacer" />
        {d.url && (
          <a className="small design-out" href={d.url} target="_blank" rel="noopener noreferrer">
            Open in Claude Design ↗
          </a>
        )}
      </div>
      <div className="design-live-status">
        {running && <span className="design-spin" aria-hidden="true" />}
        <strong>{headline}</strong>
        {running && p.next && <span className="muted small">{p.next} next</span>}
        <span className="spacer" />
        {p.total > 0 && (
          <span className="muted small mono" role="status">
            {p.done} of {p.total} frames
          </span>
        )}
      </div>
      {d.continuedIn ? (
        <div className="design-continued small">
          <span>Continued on {accountName(state.accounts[hostOf(child)], "claude", accountOf(state.sessions[d.continuedIn]))} in a new design session.</span>
          <button type="button" className="btn-text btn-small" onClick={() => actions.go({ page: "session", id: d.continuedIn! })}>
            Open it
          </button>
        </div>
      ) : d.limit && !running ? (
        <OutOfUsage child={child} account={account} progress={p} state={state} actions={actions} />
      ) : null}
      {p.total > 0 && (
        <div className="design-steps" aria-hidden="true">
          {Array.from({ length: p.total }, (_, i) => (
            <span key={i} className={i < p.done ? "done" : ""} />
          ))}
        </div>
      )}
      {p.slots.length > 0 && (
        <div className="design-thumbs">
          {p.slots.map((s) => (
            <Thumb key={s.name} child={child} slot={s} actions={actions} />
          ))}
        </div>
      )}
      <div className="design-live-foot">
        <button type="button" className="btn btn-small" onClick={open}>
          {running ? "Review so far" : "Review"}
        </button>
        <button type="button" className="btn-text btn-small" onClick={open}>
          Message Claude
        </button>
        <span className="spacer" />
        {running && p.total > 0 && <span className="muted small">You'll get a card here when all {p.total} are ready</span>}
      </div>
    </div>
  );
}
