import { hostName, type State } from "@/entities/yard";
import { HOST_STATE_LABEL, hostState } from "@/features/host-status";
import { gb, pct } from "@/shared/lib";
import { CHEVRON_RIGHT, Cloud, Icon } from "@/shared/ui";

export function HostSummary({ state, id, selected, onSelect }: { state: State; id: string; selected: boolean; onSelect(): void }) {
  const status = hostState(state, id);
  const h = status === "down" || status === "connecting" ? undefined : state.host[id];
  const entry = state.hosts.find((h) => h.id === id);
  const where = entry ? (entry.kind === "ssh" ? entry.destination : entry.url) : "This machine";
  return (
    <button type="button" className="btn-quiet host-summary" aria-label={`Select ${hostName(state, id)}`} aria-pressed={selected} onClick={onSelect}>
      <span className="host-summary-identity">
        <span className="host-summary-name">
          <span className={`dot host-dot-${status}`} />
          <strong>{hostName(state, id)}</strong>
          {entry && <Cloud size={13} />}
        </span>
        <span className="muted small">{where}</span>
        <span className={`small host-state-${status}`}>{!h && status === "ok" ? "Waiting for stats…" : HOST_STATE_LABEL[status]}</span>
      </span>
      {(
        [
          ["CPU", h ? pct(h.cpu) : "—"],
          ["Memory", h ? `${gb(h.memUsed)} GB` : "—"],
          ["Disk", h ? `${gb(h.diskUsed)} GB` : "—"],
        ] as const
      ).map(([label, value]) => (
        <span key={label} className="host-summary-metric">
          <span className="muted small">{label}</span>
          <strong>{value}</strong>
        </span>
      ))}
      <Icon d={CHEVRON_RIGHT} size={13} />
    </button>
  );
}
