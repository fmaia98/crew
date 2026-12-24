import { useEffect, useState } from "react";
import { agentHost, hostChange, moveNote } from "@/entities/agent";
import { accountChoices } from "@/entities/engine";
import { accountsOn, hostName, modelsOn, type State } from "@/entities/yard";
import type { Agent } from "@/shared/api";
import { Cloud } from "@/shared/ui";

export function useAgentMove(state: State, agent: Agent | undefined, save: (patch: Partial<Agent>) => Promise<string | null>) {
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => setTo(null), [agent?.id, agent?.host]);
  const change = (host: string) => {
    if (!agent) return;
    const accounts = accountChoices(accountsOn(state, host), agent.engine).map((a) => a.id);
    void save(hostChange(agent, host, modelsOn(state, host), accounts));
  };
  const pick = (host: string) => {
    if (!agent || host === agentHost(agent)) return;
    if (agent.chat) setTo(host);
    else change(host);
  };
  const note = agent && to ? moveNote(agent, to, (h) => hostName(state, h)) : null;
  const confirm = agent && to && (
    <div className="agent-requests" role="group" aria-label={`Move ${agent.name}`}>
      <div className="agent-request agent-move">
        <Cloud size={13} />
        <span className="agent-request-text">{note}</span>
        <span className="agent-request-actions">
          <button type="button" className="btn-text" onClick={() => setTo(null)}>
            Keep it here
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTo(null);
              change(to);
            }}
          >
            Move to {hostName(state, to)}
          </button>
        </span>
      </div>
    </div>
  );
  return { pick, confirm: confirm || null };
}
