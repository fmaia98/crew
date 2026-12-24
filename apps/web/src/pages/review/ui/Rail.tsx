import { useState } from "react";
import type { Actions } from "@/entities/yard";
import type { ReviewData } from "@/shared/api";
import type { rollup } from "../lib/review";

export function Rail({
  data,
  roll,
  sid,
  actions,
  onChanged,
}: {
  data: ReviewData;
  roll: ReturnType<typeof rollup>;
  sid: string;
  actions: Actions;
  onChanged(): void;
}) {
  const pr = data.pr;
  const [detail, setDetail] = useState<"checks" | "threads" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState<"merge" | "approve" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (what: "merge" | "approve") => {
    setPending(what);
    setProblem(null);
    const r = what === "merge" ? await actions.mergePr(sid, pr.number, "squash") : await actions.approvePr(sid, pr.number);
    setPending(null);
    setConfirm(false);
    if (r.error) setProblem(r.error);
    else onChanged();
  };
  const checks = { passed: ["ok", "✓", "Checks"], failed: ["bad", "✕", "Checks"], running: ["run", "…", "Checks"], none: ["", "–", "No checks"] }[roll.checks];
  const decision = pr.reviewDecision === "APPROVED" ? "Approved" : pr.reviewDecision === "CHANGES_REQUESTED" ? "Changes asked" : "Not reviewed";
  const done = pr.state !== "OPEN";
  return (
    <aside className="rv-rail" aria-label="Status">
      <button
        type="button"
        className={`rv-st ${checks[0]}`}
        aria-expanded={detail === "checks"}
        onClick={() => setDetail(detail === "checks" ? null : "checks")}
      >
        <span className="rv-st-icon">{checks[1]}</span>
        {checks[2]}
      </button>
      {detail === "checks" && (
        <ul className="rv-detail">
          {pr.checks.map((c, n) => (
            <li key={n} className={c.result}>
              {c.url ? (
                <a href={c.url} target="_blank" rel="noopener noreferrer">
                  {c.name}
                </a>
              ) : (
                c.name
              )}{" "}
              <span className="muted">{c.result}</span>
            </li>
          ))}
        </ul>
      )}
      <div className={`rv-st ${pr.reviewDecision === "APPROVED" ? "ok" : ""}`}>
        <span className="rv-st-icon">{pr.reviewDecision === "APPROVED" ? "✓" : "○"}</span>
        {decision}
      </div>
      <button
        type="button"
        className={`rv-st ${roll.open ? "warn" : ""}`}
        aria-expanded={detail === "threads"}
        onClick={() => setDetail(detail === "threads" ? null : "threads")}
      >
        <span className="rv-st-icon">{roll.open ? roll.open : "✓"}</span>
        {roll.open ? "Open threads" : "No open threads"}
      </button>
      {detail === "threads" && (
        <ul className="rv-detail">
          {pr.threads
            .filter((t) => !t.resolved)
            .map((t, n) => (
              <li key={n}>
                <span className="muted">
                  {t.path}
                  {t.line ? `:${t.line}` : ""}
                </span>
                <br />
                {t.comments[0]?.body.slice(0, 200)}
              </li>
            ))}
        </ul>
      )}
      <div className="rv-rail-actions">
        {done ? (
          <div className={`rv-st ${pr.state === "MERGED" ? "merged" : ""}`}>{pr.state === "MERGED" ? "Merged" : "Closed"}</div>
        ) : confirm ? (
          <div className="rv-confirm">
            <p>Squash and merge #{pr.number}?</p>
            <button type="button" className="btn-primary" disabled={pending === "merge"} onClick={() => run("merge")}>
              {pending === "merge" ? "Merging…" : "Merge"}
            </button>
            <button type="button" className="btn-text" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <>
            <button type="button" className="btn" disabled={!!pending || pr.reviewDecision === "APPROVED"} onClick={() => run("approve")}>
              {pending === "approve" ? "Approving…" : "Approve"}
            </button>
            <button type="button" className="btn-primary" disabled={pr.isDraft} onClick={() => setConfirm(true)}>
              Merge
            </button>
          </>
        )}
        {problem && <p className="rv-problem">{problem}</p>}
        <a className="rv-link" href={pr.url} target="_blank" rel="noopener noreferrer">
          GitHub ↗
        </a>
      </div>
    </aside>
  );
}
