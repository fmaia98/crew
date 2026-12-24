import { accountName, accountOf, ENGINE_NAME } from "@/entities/engine";
import { queueWait, size } from "@/entities/host";
import { STATUS_LABEL } from "@/entities/session";
import { type Actions, accountsOn, hostName, hostOnline, type State } from "@/entities/yard";
import { hostOf, type SessionMeta } from "@/shared/api";

export function SessionRows({
  state,
  actions,
  sessions,
  empty = "No sessions to show",
  showHost = false,
  search,
}: {
  state: State;
  actions: Actions;
  sessions: SessionMeta[];
  empty?: string;
  showHost?: boolean;
  search?: { query: string; clear: () => void };
}) {
  if (!sessions.length && search?.query.trim())
    return (
      <div className="focused-empty" role="status">
        <strong>No sessions match your search.</strong>
        <button type="button" className="btn" onClick={search.clear}>
          Clear search
        </button>
      </div>
    );
  if (!sessions.length)
    return (
      <div className="focused-empty">
        <strong>{empty}</strong>
        <p className="muted">Start a session whenever you're ready.</p>
        <button type="button" className="btn" onClick={() => actions.go({ page: "new" })}>
          New session
        </button>
      </div>
    );
  return (
    <div className="focused-session-list">
      {sessions.map((s) => {
        const host = hostOf(s);
        const usage = state.host[host]?.sessions?.find((u) => u.id === s.id);
        const wait = queueWait(s);
        const queued = state.host[host]?.pressure || state.host[host]?.queued?.find((q) => q.id === s.id)?.reason;
        return (
          <button type="button" key={s.id} className="btn-quiet focused-session-row" onClick={() => actions.go({ page: "session", id: s.id })}>
            <span className="focused-session-identity">
              <strong>{s.title}</strong>
              <span className="muted small">
                {ENGINE_NAME[s.engine]} · {accountName(accountsOn(state, host), s.engine, accountOf(s))}
                {showHost ? ` · ${hostName(state, host)}` : ""}
              </span>
              {wait && (
                <span className={wait.stuck ? "warn small" : "muted small"}>{[wait.stuck && "Stuck", wait.text, queued].filter(Boolean).join(" · ")}</span>
              )}
            </span>
            <span className={`focused-session-state ${s.status === "needs_approval" ? "warn" : "muted"}`}>
              <span className={`dot dot-${s.status}`} />
              {!hostOnline(state, host)
                ? "Offline"
                : !s.archived
                  ? STATUS_LABEL[s.status]
                  : s.status === "idle"
                    ? "Archived"
                    : `Archived · ${STATUS_LABEL[s.status]}`}
            </span>
            <span className="focused-session-resources muted small">
              {usage ? (
                <>
                  {size(usage.memBytes)}
                  <br />
                  {usage.cpuCores.toFixed(1)} cores
                </>
              ) : (
                "—"
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
