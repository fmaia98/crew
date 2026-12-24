import { keptNote } from "@/entities/agent";
import { type Actions, hostName, type State } from "@/entities/yard";
import { type Agent, hostOf } from "@/shared/api";

export function EarlierConversations({ state, actions, agent }: { state: State; actions: Actions; agent: Agent }) {
  const earlier = [...(agent.previous ?? [])].reverse().filter((id) => state.sessions[id]);
  const kept = keptNote(agent, state.hosts);
  if (!earlier.length && !kept) return null;
  return (
    <>
      {kept && (
        <div className="note agent-earlier agent-kept" role="status">
          {kept}
          <button type="button" className="btn-text note-link" onClick={() => actions.go({ page: "hosts" })}>
            Open Hosts
          </button>
        </div>
      )}
      {earlier.map((id) => (
        <div key={id} className="note agent-earlier">
          Earlier messages with {agent.name} are on {hostName(state, hostOf(state.sessions[id]))}.
          <button type="button" className="btn-text note-link" onClick={() => actions.go({ page: "session", id })}>
            Open them
          </button>
        </div>
      ))}
    </>
  );
}
