import { type ReactNode, useState } from "react";
import { agentHost, hasSlackSessions } from "@/entities/agent";
import { type Actions, hostName, hostOnline, type State } from "@/entities/yard";
import { AgentAbout, AgentFaceButton, AgentName } from "@/features/edit-agent";
import { SlackSetup } from "@/features/slack-setup";
import type { Agent } from "@/shared/api";
import { Cloud, Icon, MenuButton, SLACK_MARK } from "@/shared/ui";

export function AgentBar({
  state,
  agent,
  actions,
  host = agentHost(agent),
  busy = false,
  children,
}: {
  state: State;
  agent: Agent;
  actions: Actions;
  host?: string;
  busy?: boolean;
  children?: ReactNode;
}) {
  const [slackOpen, setSlackOpen] = useState(false);
  const slack = state.slack?.agentApps?.[agent.id];
  const slackLabel = slack?.step === "ready" ? "In Slack" : slack ? "Finish Slack" : "Add to Slack";
  return (
    <header className="bar agent-bar">
      <MenuButton />
      <AgentFaceButton actions={actions} agent={agent} size="sm" busy={busy} />
      <h1 className="agent-bar-name">
        <AgentName state={state} actions={actions} agent={agent} />
      </h1>
      {agent.about && (
        <span className="small agent-bar-about">
          <AgentAbout actions={actions} agent={agent} />
        </span>
      )}
      {host !== "local" && (
        <span className="muted small bar-host">
          <Cloud size={13} />
          <span title={hostName(state, host)}>
            {hostName(state, host)}
            {!hostOnline(state, host) && " · offline"}
          </span>
        </span>
      )}
      <span className="spacer" />
      {children}
      {hasSlackSessions(state, agent) && (
        <button
          type="button"
          className="btn-text agent-sessions-button"
          aria-label="Slack sessions"
          onClick={() => actions.go({ page: "agentSessions", id: agent.id })}
        >
          <span className="agent-slack-label">Slack </span>sessions
        </button>
      )}
      <button
        type="button"
        className={`btn-text agent-slack-button${slack?.state === "connected" ? " is-live" : ""}`}
        aria-label={slackLabel}
        title={slack?.step === "ready" ? `${agent.name} in Slack` : `Let people @mention ${agent.name} in Slack`}
        onClick={() => setSlackOpen(true)}
      >
        <Icon d={SLACK_MARK} size={13} />
        <span className="agent-slack-label">{slackLabel}</span>
      </button>
      <button type="button" className="btn-text" onClick={() => actions.go({ page: "agentEdit", id: agent.id })}>
        Edit
      </button>
      {slackOpen && <SlackSetup state={state} actions={actions} agent={agent} onClose={() => setSlackOpen(false)} />}
    </header>
  );
}
