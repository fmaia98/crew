import { useSeen } from "@/entities/session";
import type { Actions, State } from "@/entities/yard";
import { useNow } from "@/shared/lib";
import { Icon, MenuButton, PLUS } from "@/shared/ui";
import { useNewAgent } from "../model/useNewAgent";
import { AgentCard } from "./AgentCard";

export function AgentsPage({ state, actions }: { state: State; actions: Actions }) {
  const now = useNow(30_000);
  const seen = useSeen(state.sessions, null);
  const fresh = useNewAgent(state, actions);
  return (
    <div className="hosts automations agents">
      <header className="bar">
        <MenuButton />
        <h1>Mates</h1>
        <span className="spacer" />
        <button type="button" className="btn" disabled={fresh.making || !state.connected} onClick={() => void fresh.make()}>
          <Icon d={PLUS} size={13} />
          New mate
        </button>
      </header>
      <div className="scroll">
        <div className="hosts-inner automation-list">
          {fresh.error && (
            <div className="small automation-message" role="alert">
              {fresh.error}
            </div>
          )}
          <div className="automation-grid">
            {state.agents.map((a) => (
              <AgentCard key={a.id} state={state} actions={actions} agent={a} now={now} seenAt={seen.seenAt} />
            ))}
            {state.agents.length === 0 && state.connected && (
              <button type="button" className="btn-quiet host-empty agent-empty" disabled={fresh.making} onClick={() => void fresh.make()}>
                <Icon d={PLUS} size={16} />
                <span>
                  <strong>Make a mate</strong>
                  <span className="muted small">
                    Tell it what it is for and it sets itself up. Type @ and its name in any message, or in Slack, to reach it.
                  </span>
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
