import { stallNote } from "@/entities/host";
import type { Actions, State } from "@/entities/yard";

export function StallNote({ state, actions, sessionId, host }: { state: State; actions: Actions; sessionId: string; host: string }) {
  const text = stallNote(state.host[host], sessionId);
  if (!text) return null;
  return (
    <div className="note stall-note" role="status">
      {text}
      <button type="button" className="btn-text note-link" onClick={() => actions.go({ page: "hosts", host, tab: "system" })}>
        See Hosts
      </button>
    </div>
  );
}
