import { useState } from "react";
import { AgentAvatar, agentHost } from "@/entities/agent";
import { permissionLabel } from "@/entities/engine";
import { type Actions, homeOn, type State } from "@/entities/yard";
import { SlackSetup } from "@/features/slack-setup";
import type { Agent, AgentRequest } from "@/shared/api";
import { tilde } from "@/shared/lib";
import { Icon, SLACK_MARK } from "@/shared/ui";

export function AgentRequests({ state, actions, agent }: { state: State; actions: Actions; agent: Agent }) {
  const [slackOpen, setSlackOpen] = useState(false);
  const r = agent.request;
  const dialog = slackOpen && <SlackSetup state={state} actions={actions} agent={agent} onClose={() => setSlackOpen(false)} />;
  if (!r || (!r.cwd && !r.permission && !r.slack)) return dialog || null;
  const answer = (part: keyof AgentRequest, allow: boolean) => actions.answerRequest(agent.id, part, allow);
  const rows: { part: keyof AgentRequest; text: string; allow: string; onAllow(): void }[] = [];
  if (r.cwd)
    rows.push({
      part: "cwd",
      text: `${agent.name} asks to work in ${tilde(r.cwd, homeOn(state, agentHost(agent)))}.`,
      allow: "Allow",
      onAllow: () => answer("cwd", true),
    });
  if (r.permission)
    rows.push({
      part: "permission",
      text: `${agent.name} asks for ${permissionLabel(r.permission)}${r.permission === "full" ? ": it would run anything without asking" : r.permission === "acceptEdits" ? ": it would change files without asking" : ""}.`,
      allow: `Give ${permissionLabel(r.permission)}`,
      onAllow: () => answer("permission", true),
    });
  if (r.slack)
    rows.push({
      part: "slack",
      text: `${agent.name} asks to join Slack, so people can @mention it there.`,
      allow: "Add to Slack",
      onAllow: () => {
        setSlackOpen(true);
        answer("slack", true);
      },
    });
  return (
    <div className="agent-requests" role="group" aria-label={`${agent.name} asks`}>
      {rows.map((row) => (
        <div key={row.part} className="agent-request">
          <AgentAvatar agent={agent} size="xs" still />
          <span className="agent-request-text">{row.text}</span>
          <span className="agent-request-actions">
            <button type="button" className="btn-text" onClick={() => answer(row.part, false)}>
              Not now
            </button>
            <button type="button" className="btn" onClick={row.onAllow}>
              {row.part === "slack" && <Icon d={SLACK_MARK} size={12} />}
              {row.allow}
            </button>
          </span>
        </div>
      ))}
      {dialog}
    </div>
  );
}
