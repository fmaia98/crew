import { useState } from "react";
import { hostName, hostOnline, type State } from "@/entities/yard";
import { CLOUD, Icon, LAPTOP, PLUS } from "@/shared/ui";
import { ChipMenu } from "./ChipMenu";

export function HostPicker(props: { state: State; value: string; onChange(host: string): void; onAddHost(): void; allowOffline?: boolean }) {
  const { state, value } = props;
  const [open, setOpen] = useState(false);
  const pick = (host: string) => {
    props.onChange(host);
    setOpen(false);
  };
  const remote = state.hosts.find((h) => h.id === value);
  return (
    <ChipMenu
      menuLabel="Hosts"
      icon={remote ? <Icon d={CLOUD} /> : <Icon d={LAPTOP} />}
      label={remote ? remote.name : hostName(state, "local")}
      title="Where the session runs"
      open={open}
      setOpen={setOpen}
    >
      <button type="button" className={`picker-item menu-item ${value === "local" ? "active" : ""}`} onClick={() => pick("local")}>
        <Icon d={LAPTOP} />
        <span className="menu-label">{hostName(state, "local")}</span>
      </button>
      {state.hosts.map((h) => {
        const online = hostOnline(state, h.id);
        return (
          <button
            type="button"
            key={h.id}
            className={`picker-item menu-item ${value === h.id ? "active" : ""}`}
            disabled={!online && !props.allowOffline}
            onClick={() => pick(h.id)}
          >
            <Icon d={CLOUD} />
            <span className="menu-label">{h.name}</span>
            {!online && <span className="muted small menu-aside">{h.status === "error" ? "unreachable" : h.status}</span>}
          </button>
        );
      })}
      <div className="menu-divider" />
      <button type="button" className="picker-item menu-item" onClick={props.onAddHost}>
        <Icon d={PLUS} />
        <span>Add a host…</span>
      </button>
    </ChipMenu>
  );
}
