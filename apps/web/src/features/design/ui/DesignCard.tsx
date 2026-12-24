import { useState } from "react";
import { briefSummary } from "@/entities/design";
import { ENGINE_NAME, EngineIcon } from "@/entities/engine";
import type { Actions, State } from "@/entities/yard";
import type { DesignBrief, Item, SessionMeta } from "@/shared/api";
import { useDesignAccounts } from "../model/useDesignAccounts";
import { AccountPicker } from "./AccountPicker";
import { DesignBriefDialog } from "./DesignBriefDialog";

type Card = Extract<Item, { kind: "design" }>;

export function DesignCard({ item, meta, state, actions }: { item: Card; meta: SessionMeta; state: State; actions: Actions }) {
  const engine = ENGINE_NAME[meta.engine];
  if (item.outcome === "started") {
    const child = item.session ? state.sessions[item.session] : undefined;
    if (child?.kind === "design") return null;
    return (
      <div className="connect-line design-line" role="status">
        <EngineIcon engine="claude" size={16} />
        <span>Claude design sub-session started.</span>
        {item.session && (
          <button type="button" className="btn-text btn-small" onClick={() => actions.go({ page: "session", id: item.session! })}>
            Open{child ? ` ${child.title}` : ""}
          </button>
        )}
      </div>
    );
  }
  if (item.outcome === "declined") {
    return (
      <div className="connect-line design-line muted" role="status">
        <EngineIcon engine="claude" size={16} />
        <span>Kept the design in {engine}. The agent was told.</span>
      </div>
    );
  }
  return <OpenCard item={item} meta={meta} state={state} actions={actions} />;
}

function OpenCard({ item, meta, state, actions }: { item: Card; meta: SessionMeta; state: State; actions: Actions }) {
  const engine = ENGINE_NAME[meta.engine];
  const accounts = useDesignAccounts(meta.id, actions);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const brief: DesignBrief = { brief: item.brief, screens: item.screens, sizes: item.sizes, directions: item.directions, files: item.files };
  const start = async () => {
    setBusy(true);
    setError(null);
    const r = await actions.startDesign(meta.id, brief, accounts.account, item.requestId, accounts.remember);
    setBusy(false);
    if ("error" in r) setError(r.error);
  };
  const none = accounts.rows !== null && accounts.usable.length === 0;
  return (
    <div className="connect design-card" role="group" aria-label="Design with Claude">
      <div className="connect-head">
        <span className="design-mark" aria-hidden="true">
          <EngineIcon engine="claude" size={18} />
        </span>
        <div className="connect-title">
          <strong>This is design work</strong>
          <span className="muted">Claude has the design taste: start a Claude design sub-session?</span>
        </div>
      </div>
      <div className="design-brief">
        <div className="design-brief-head">
          <span className="muted small">Brief, drafted by {engine}</span>
          <button type="button" className="btn-text btn-small" onClick={() => setEditing(true)}>
            Edit
          </button>
        </div>
        <p className="design-brief-text">{item.brief}</p>
        <span className="muted small">{briefSummary(brief)}</span>
      </div>
      {item.files.length > 0 && (
        <div className="design-files" aria-label="Files for the designer">
          {item.files.map((f) => (
            <code key={f} className="design-file" title={f}>
              {f.split("/").pop()}
            </code>
          ))}
        </div>
      )}
      <div className="design-run">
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
        {accounts.usable.length > 0 && <AccountPicker accounts={accounts} meta={meta} state={state} actions={actions} />}
        {none && <span className="muted small">No Claude account here can make Claude Design projects.</span>}
        <span className="muted small">Opus 5.5</span>
      </div>
      {error && (
        <div className="small error-line" role="alert">
          {error}
        </div>
      )}
      <div className="connect-actions">
        <button type="button" className="btn-primary btn-claude" disabled={busy || !accounts.account || none} onClick={() => void start()}>
          {busy ? "Starting…" : "Design with Claude"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => actions.declineDesign(meta.id, item.requestId)}>
          Keep it in {engine}
        </button>
      </div>
      {editing && (
        <DesignBriefDialog
          session={meta}
          state={state}
          actions={actions}
          initial={brief}
          requestId={item.requestId}
          drafter={engine}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
