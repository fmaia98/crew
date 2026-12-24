import { useEffect } from "react";
import { agentHost, conversationOf } from "@/entities/agent";
import { PeekScope } from "@/entities/pull-request";
import { type Actions, hostName, hostOnline, type State } from "@/entities/yard";
import { AgentBar, SessionView } from "@/widgets/session-view";
import { AgentPlaces } from "./AgentPlaces";
import { AgentStart } from "./AgentStart";
import { EarlierConversations } from "./EarlierConversations";

export function AgentView({ state, actions, id }: { state: State; actions: Actions; id: string }) {
  const agent = state.agents.find((a) => a.id === id);
  const chat = agent ? conversationOf(agent, state.sessions) : undefined;
  const asked = chat?.needsYou?.at;
  useEffect(() => {
    if (!asked) return;
    const look = () => {
      if (document.visibilityState === "visible" && document.hasFocus()) actions.agentSeen(id);
    };
    look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [asked, id]);
  if (!agent) return null;
  const host = agentHost(agent);
  if (!chat && agent.chat && host !== "local" && !Object.hasOwn(state.home, host)) {
    return (
      <div className="session">
        <main className="thread">
          <AgentBar state={state} agent={agent} actions={actions} host={host} />
          <div className="scroll">
            <div className="column">
              <div className="note" role="status">
                {hostOnline(state, host) ? "Loading conversation…" : `Waiting for ${hostName(state, host)} to reconnect.`}
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }
  const earlier = <EarlierConversations state={state} actions={actions} agent={agent} />;
  if (!chat)
    return (
      <AgentStart
        key={agent.id}
        state={state}
        actions={actions}
        agent={agent}
        earlier={
          <>
            <AgentPlaces state={state} actions={actions} agent={agent} />
            {earlier}
          </>
        }
      />
    );
  return (
    <PeekScope sessionId={chat.id} peek={actions.peekPr}>
      <SessionView key={chat.id} meta={chat} state={state} actions={actions} before={earlier} />
    </PeekScope>
  );
}
