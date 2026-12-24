import { activePlaces } from "@/entities/agent";
import type { Actions, State } from "@/entities/yard";
import type { Agent } from "@/shared/api";

export function AgentPlaces({ state, actions, agent }: { state: State; actions: Actions; agent: Agent }) {
  const places = activePlaces(state, agent);
  if (!places.length) return null;
  return (
    <section className="agent-places" aria-label="Slack places">
      <h2 className="small">Slack places</h2>
      <ul className="connector-list">
        {places.map((place) => {
          const waiting = state.sessions[place.sessionId]?.status === "needs_approval";
          return (
            <li key={place.sessionId} className="connector">
              <button type="button" className="btn-quiet agent-place" onClick={() => actions.go({ page: "session", id: place.sessionId })}>
                <span>{place.name}</span>
                <span className="small muted">
                  {waiting && <strong>Needs approval · </strong>}
                  <time dateTime={new Date(place.at).toISOString()}>{new Date(place.at).toLocaleString()}</time>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
