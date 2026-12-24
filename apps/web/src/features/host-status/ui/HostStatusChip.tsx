import { type Actions, hostName, type State } from "@/entities/yard";
import { pct } from "@/shared/lib";
import { Cloud } from "@/shared/ui";
import { HOST_STATE_LABEL, hostState } from "../lib/hostState";

export function HostStatusChip({ state, actions, id }: { state: State; actions: Actions; id: string }) {
  const stats = state.host[id];
  const status = hostState(state, id);
  const name = hostName(state, id);
  const hasStats = (status === "ok" || status === "busy") && stats && stats.memTotal > 0;
  const summary = hasStats ? `${pct(stats.cpu)} · ${pct((stats.memUsed / stats.memTotal) * 100)}` : HOST_STATE_LABEL[status];
  const detail = hasStats ? `${HOST_STATE_LABEL[status]} · CPU ${pct(stats.cpu)} · Memory ${pct((stats.memUsed / stats.memTotal) * 100)}` : summary;
  return (
    <button
      type="button"
      className="btn-quiet usage-chip host-status-chip"
      onClick={() => actions.go({ page: "hosts", host: id })}
      title={detail}
      aria-label={`${name} status · ${detail}`}
    >
      <span className={`dot host-dot-${status}`} aria-hidden="true" />
      <span className="host-name">{name}</span>
      {id !== "local" && <Cloud size={12} />}
      <span className="host-stat">{summary}</span>
    </button>
  );
}
