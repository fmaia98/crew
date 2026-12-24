import { type Agent, hostOf, type SessionMeta, type SlackView } from "@/shared/api";
import { agentHost } from "./agents";

export interface SlackSessions {
  slack: SlackView | null;
  sessions: Record<string, SessionMeta>;
}

export function activePlaces(state: SlackSessions, agent: Agent) {
  return (state.slack?.places ?? [])
    .filter((place) => {
      const session = state.sessions[place.sessionId];
      return session ? hostOf(session) === agentHost(agent) : place.sessionId.startsWith(`${agentHost(agent)}~`);
    })
    .filter((place) => place.agentId === agent.id);
}

export function hasSlackSessions(state: SlackSessions, agent: Agent): boolean {
  return state.slack?.agentApps?.[agent.id]?.step === "ready" || !!state.slack?.places?.some((place) => place.agentId === agent.id);
}
