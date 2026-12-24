import { hostOnline, type State } from "@/entities/yard";
import type { Host } from "@/shared/api";

const hostPressure = (h: Host) => (h.pressure !== undefined ? !!h.pressure : h.load > h.cores || h.memUsed / h.memTotal > 0.9);

type HostState = "ok" | "busy" | "down" | "connecting";
export function hostState(state: State, id: string): HostState {
  const entry = state.hosts.find((h) => h.id === id);
  if (id !== "local" && !hostOnline(state, id)) return entry?.status === "connecting" ? "connecting" : "down";
  const stats = state.host[id];
  return stats && hostPressure(stats) ? "busy" : "ok";
}
export const HOST_STATE_LABEL: Record<HostState, string> = { ok: "Healthy", busy: "Under pressure", down: "Offline", connecting: "Connecting" };
