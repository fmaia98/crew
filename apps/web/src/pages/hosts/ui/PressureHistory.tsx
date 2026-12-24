import { ENGINE_NAME } from "@/entities/engine";
import { episodeLength, episodePeaks, episodeStart, mergePages, resourceText } from "@/entities/host";
import type { Actions, State } from "@/entities/yard";
import type { Host, PressureEpisode } from "@/shared/api";

export function PressureHistory({ state, actions, id, host }: { state: State; actions: Actions; id: string; host: Host }) {
  const older = state.pressureOlder[id];
  const closed = mergePages(host.episodes ?? [], older?.episodes ?? []);
  const all = host.episode ? [host.episode, ...closed] : closed;
  const more = older ? older.more : (host.episodes?.length ?? 0) >= 5;
  return (
    <section className="pressure-history" aria-label="Pressure">
      <h3>Pressure</h3>
      {all.length === 0 ? (
        <p className="muted small">No overload in the last 7 days.</p>
      ) : (
        <ol className="pressure-list">
          {all.map((ep) => (
            <EpisodeRow key={ep.id} state={state} actions={actions} ep={ep} />
          ))}
        </ol>
      )}
      {more && closed.length > 0 && (
        <button type="button" className="btn-text" disabled={older?.loading} onClick={() => actions.loadPressure(id, closed[closed.length - 1].start)}>
          {older?.loading ? "Loading…" : "Show older"}
        </button>
      )}
    </section>
  );
}

function EpisodeRow({ state, actions, ep }: { state: State; actions: Actions; ep: PressureEpisode }) {
  const open = ep.end == null;
  return (
    <li className="pressure-episode">
      <div className="pressure-episode-head">
        <strong>{episodeStart(ep)}</strong>
        <span className={open ? "small pressure-now" : "muted small"}>{open ? `Now · ${episodeLength(ep, ep.lastSeen)}` : episodeLength(ep, ep.lastSeen)}</span>
      </div>
      <div className="muted small">{episodePeaks(ep)}</div>
      {(ep.top.sessions.length > 0 || ep.top.procs.length > 0) && (
        <ul className="pressure-tops" aria-label="Top use at the peak">
          {ep.top.sessions.map((s) => (
            <li key={s.id}>
              {state.sessions[s.id] ? (
                <button type="button" className="btn-text note-link pressure-session" onClick={() => actions.go({ page: "session", id: s.id })}>
                  {s.title}
                </button>
              ) : (
                <span>{s.title}</span>
              )}
              <span className="muted small">
                {ENGINE_NAME[s.engine] ?? s.engine}
                {s.automation ? ` · ${s.automation}` : ""} · {resourceText(s)}
              </span>
            </li>
          ))}
          {ep.top.procs.map((p) => (
            <li key={p.pid}>
              <code title={p.cmd}>{p.cmd}</code>
              <span className="muted small">
                not a session · pid {p.pid} · {resourceText(p)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
