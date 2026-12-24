import { AgentAvatar, type AgentTone, activePlaces, agentHost, agentStatus, conversationOf, handleOf, hasSlackSessions, runsOn } from "@/entities/agent";
import { accountLabel, permissionLabel } from "@/entities/engine";
import { type Actions, accountsOn, hostName, hostOnline, modelsOn, type State } from "@/entities/yard";
import type { Agent } from "@/shared/api";
import { Cloud, Icon, SLACK_MARK } from "@/shared/ui";

const PENCIL = "M4 20h4L19 9l-4-4L4 16ZM13.5 6.5l4 4";
const MARK: Record<AgentTone, string> = {
  live: "working",
  approval: "approval",
  needsYou: "approval",
  answered: "answered",
  ok: "done",
  bad: "failed",
  quiet: "idle",
  offline: "idle",
};

export const openAgent = (agent: Agent, actions: Actions) => actions.go({ page: "agent", id: agent.id });

const offlineHost = (state: State, agent: Agent): string | undefined => {
  const host = agentHost(agent);
  return host !== "local" && !hostOnline(state, host) ? hostName(state, host) : undefined;
};

const howItRuns = (state: State, agent: Agent) =>
  runsOn(agent, modelsOn(state, agentHost(agent)), permissionLabel(agent.permission), accountLabel(accountsOn(state, agentHost(agent)), agent));

function RunsLine({ state, agent, className }: { state: State; agent: Agent; className: string }) {
  const host = agentHost(agent);
  const text = howItRuns(state, agent);
  if (host === "local") return <div className={className}>{text}</div>;
  return (
    <div className={`${className} agent-runs-remote`} title={`Runs on ${hostName(state, host)}`}>
      <Cloud size={12} />
      <span>
        {hostName(state, host)} · {text}
      </span>
    </div>
  );
}

export function AgentCard({ state, actions, agent, now, seenAt }: { state: State; actions: Actions; agent: Agent; now: number; seenAt(id: string): number }) {
  const chat = conversationOf(agent, state.sessions);
  const waiting = activePlaces(state, agent).some((p) => state.sessions[p.sessionId]?.status === "needs_approval");
  const status = waiting
    ? { tone: "approval" as const, text: "Slack request needs approval" }
    : agentStatus(agent, state.sessions, now, chat ? seenAt(chat.id) : Infinity, offlineHost(state, agent));
  const asks = !!(agent.request?.cwd || agent.request?.permission || agent.request?.slack);
  const tone: AgentTone = asks && status.tone !== "approval" ? "needsYou" : status.tone;
  const text = tone !== status.tone ? "Asks you for something" : status.text;
  const inSlack = state.slack?.agentApps?.[agent.id]?.step === "ready";
  return (
    <section className="automation agent-card" aria-label={agent.name}>
      <button type="button" className="btn-quiet agent-card-head" title={`Open ${agent.name}'s conversation`} onClick={() => openAgent(agent, actions)}>
        <AgentAvatar agent={agent} busy={status.tone === "live"} />
        <span className="agent-card-name">
          <strong className="automation-name">{agent.name}</strong>
          <span className="muted small">{agent.setup ? "Setting up" : `@${handleOf(agent)}`}</span>
        </span>
      </button>
      {agent.about ? (
        <p className="agent-about small">{agent.about}</p>
      ) : (
        agent.setup && <p className="agent-about small muted">Tell it what it is for in its conversation.</p>
      )}
      <RunsLine state={state} agent={agent} className="automation-when muted small" />
      {inSlack && (
        <div className="agent-card-slack muted small" title={`People can @mention ${agent.name} in Slack`}>
          <Icon d={SLACK_MARK} size={11} />
          In Slack
        </div>
      )}
      <div className={`automation-status status-${tone}`} title={text}>
        <span className={`mark mark-${MARK[tone]}`} aria-hidden="true">
          {(tone === "approval" || tone === "needsYou") && <span className="mark-bang">!</span>}
        </span>
        <span className="automation-status-text">{text}</span>
      </div>
      <div className="automation-foot">
        <button type="button" className="btn agent-message" onClick={() => openAgent(agent, actions)}>
          Message
        </button>
        {hasSlackSessions(state, agent) && (
          <button type="button" className="btn" onClick={() => actions.go({ page: "agentSessions", id: agent.id })}>
            Slack sessions
          </button>
        )}
        <span className="spacer" />
        <button
          type="button"
          className="btn-icon"
          aria-label={`Edit: ${agent.name}`}
          title="Edit"
          onClick={() => actions.go({ page: "agentEdit", id: agent.id })}
        >
          <Icon d={PENCIL} size={14} />
        </button>
      </div>
    </section>
  );
}
