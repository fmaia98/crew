import { useState } from "react";
import { DESIGN_SIZES } from "@/entities/design";
import { ENGINE_NAME, EngineIcon } from "@/entities/engine";
import type { Actions, State } from "@/entities/yard";
import type { DesignBrief, SessionMeta } from "@/shared/api";
import { useEscape } from "@/shared/lib";
import { useDesignAccounts } from "../model/useDesignAccounts";
import { AccountList, ORG_NOTE, RememberBox } from "./AccountPicker";

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export function DesignBriefDialog({
  session,
  state,
  actions,
  initial,
  requestId,
  drafter,
  onClose,
}: {
  session: SessionMeta;
  state: State;
  actions: Actions;
  initial?: DesignBrief;
  requestId?: string;
  drafter?: string;
  onClose(): void;
}) {
  useEscape(true, onClose);
  const accounts = useDesignAccounts(session.id, actions);
  const [goal, setGoal] = useState(initial?.brief ?? "");
  const [screens, setScreens] = useState((initial?.screens ?? []).join("\n"));
  const [sizes, setSizes] = useState<string[]>(initial?.sizes.length ? initial.sizes : ["desktop", "iphone"]);
  const [directions, setDirections] = useState(initial?.directions ?? 2);
  const [files, setFiles] = useState((initial?.files ?? []).join("\n"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const engine = ENGINE_NAME[session.engine];
  const ready = goal.trim() && sizes.length > 0 && accounts.account && !busy;
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const r = await actions.startDesign(
      session.id,
      { brief: goal.trim(), screens: lines(screens), sizes, directions, files: lines(files) },
      accounts.account,
      requestId,
      accounts.remember,
    );
    setBusy(false);
    if ("error" in r) setError(r.error);
    else onClose();
  };
  const toggleSize = (id: string) =>
    setSizes((now) => (now.includes(id) ? now.filter((s) => s !== id) : DESIGN_SIZES.map((s) => s.id).filter((s) => s === id || now.includes(s))));
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal design-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Brief for Claude"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="modal-head">
          <EngineIcon engine="claude" size={18} />
          <div className="design-dialog-title">
            <h2>Brief for Claude</h2>
            <span className="muted small">
              A new design sub-session under {session.title}
              {drafter ? `, from ${drafter}'s draft` : ""}
            </span>
          </div>
        </div>
        <div className="design-field">
          <span className="muted small">Account</span>
          {accounts.rows === null && !accounts.error && (
            <span className="muted small" role="status">
              Checking Claude accounts…
            </span>
          )}
          {accounts.error && (
            <span className="bad small" role="alert">
              {accounts.error}
            </span>
          )}
          {accounts.rows && <AccountList accounts={accounts} meta={session} state={state} actions={actions} />}
          {accounts.rows && <RememberBox accounts={accounts} meta={session} />}
          <span className="muted small">{ORG_NOTE} The account cannot change during the design.</span>
        </div>
        <label className="design-field">
          <span className="muted small">Goal</span>
          <textarea
            className="field"
            aria-label="Goal"
            rows={4}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="What to design, for whom, and what good looks like. Name what must not change."
            autoFocus
          />
        </label>
        <div className="design-two">
          <label className="design-field">
            <span className="muted small">Screens, one per line</span>
            <textarea
              className="field"
              aria-label="Screens"
              rows={3}
              value={screens}
              onChange={(e) => setScreens(e.target.value)}
              placeholder={"Billing overview\nInvoices, empty state"}
            />
          </label>
          <div className="design-field">
            <span className="muted small">Sizes</span>
            <div className="design-sizes">
              {DESIGN_SIZES.map((s) => (
                <label key={s.id} className="design-size">
                  <input type="checkbox" checked={sizes.includes(s.id)} onChange={() => toggleSize(s.id)} />
                  <span>{s.name}</span>
                  <span className="muted small">{s.size}</span>
                </label>
              ))}
            </div>
            <span className="muted small">Directions</span>
            <div className="segmented design-directions" role="group" aria-label="Directions">
              {[1, 2, 3, 4].map((n) => (
                <button key={n} type="button" aria-pressed={directions === n} onClick={() => setDirections(n)}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        </div>
        <label className="design-field">
          <span className="muted small">Files to read first, one per line</span>
          <textarea
            className="field mono"
            aria-label="Files to read first"
            rows={2}
            value={files}
            onChange={(e) => setFiles(e.target.value)}
            placeholder="src/routes/billing/BillingPage.tsx"
          />
        </label>
        {error && (
          <div className="small error-line" role="alert">
            {error}
          </div>
        )}
        <div className="row design-foot">
          <span className="muted small">
            The result comes back to {session.title} for {engine} to build.
          </span>
          <span className="spacer" />
          <button type="button" className="btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary btn-claude" disabled={!ready}>
            {busy ? "Starting…" : "Start design"}
          </button>
        </div>
      </form>
    </div>
  );
}
