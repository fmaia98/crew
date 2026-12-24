import { type ReactNode, useMemo, useState } from "react";
import { agentHost, agentWhere, leadingMention } from "@/entities/agent";
import { type Actions, homeOn, hostName, hostOnline, type State, type UploadTarget } from "@/entities/yard";
import { Composer } from "@/features/composer";
import { AgentAbout, AgentFaceButton, useAgentMove, useAgentSave } from "@/features/edit-agent";
import { AgentRunPickers, agentSettings, HostPicker } from "@/features/session-setup";
import { SlackSetup } from "@/features/slack-setup";
import type { Agent, Attachment } from "@/shared/api";
import { tilde } from "@/shared/lib";
import { Icon, SLACK_MARK } from "@/shared/ui";
import { AgentBar, AgentRequests } from "@/widgets/session-view";

const FIRST_IDEAS = [
  "Review my pull requests and say what to fix",
  "Watch my deploys and tell me in Slack when one fails",
  "Answer questions about this codebase",
];

export function AgentStart({ state, actions, agent, earlier }: { state: State; actions: Actions; agent: Agent; earlier?: ReactNode }) {
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [slackOpen, setSlackOpen] = useState(false);
  const host = agentHost(agent);
  const online = hostOnline(state, host);
  const edit = useAgentSave(actions, agent.id);
  const move = useAgentMove(state, agent, edit.save);
  const target = useMemo<UploadTarget>(() => (host === "local" ? {} : { host }), [host]);
  const send = async (text: string, attachments: Attachment[]) => {
    const routed = leadingMention(text, state.agents);
    const to = routed?.agent ?? agent;
    const body = routed ? routed.rest : text;
    if (!body && !attachments.length) return false;
    setSending(true);
    setError(null);
    const r = await actions.askAgent(
      to.id,
      body,
      attachments.map((a) => a.id),
    );
    setSending(false);
    if (r.error) {
      setError(r.error);
      return false;
    }
  };
  const where = agentWhere(agent, (h) => hostName(state, h), tilde(agent.cwd, homeOn(state, host)));
  const discard = () => {
    void actions.deleteAgent(agent.id);
    actions.go({ page: "agents" });
  };
  return (
    <div className="agent-page">
      <AgentBar state={state} agent={agent} actions={actions} />
      <div className="new agent-start">
        <div className="new-inner">
          <div className="agent-start-face">
            <AgentFaceButton actions={actions} agent={agent} size={agent.setup ? "xl" : "lg"} />
          </div>
          {agent.setup ? (
            <>
              <h1>Hi! What should I do?</h1>
              <p className="agent-start-about muted">
                Tell me in your own words. I'll pick a name, write my own instructions and set myself up. Later, just tell me to change anything: my name, look,
                model, folder or access.
              </p>
            </>
          ) : (
            <>
              <h1>Message {agent.name}</h1>
              <p className="agent-start-about muted">
                <AgentAbout actions={actions} agent={agent} />
              </p>
            </>
          )}
          {earlier}
          <AgentRequests state={state} actions={actions} agent={agent} />
          {state.slack?.agentApps?.[agent.id]?.ownerDmSync && <p className="muted small">Text messages sync with your Slack DM.</p>}
          <Composer
            placeholder={agent.setup ? "What it is for, where it works, what it should never do" : `Message ${agent.name}`}
            rows={1}
            large
            draft={`agent:${agent.id}`}
            target={target}
            skills={{ host, cwd: agent.cwd, load: actions.listSkills }}
            upload={actions.upload}
            transcribe={actions.transcribe}
            voiceReady={actions.voiceReady}
            busy={sending || !online}
            onSubmit={send}
            mentions={state.agents}
            mentionHint={(other) => (other.id === agent.id ? null : `Goes to ${other.name}`)}
            settings={agentSettings(state, agent)}
            setupTitle="Mate setup"
          >
            <AgentRunPickers state={state} actions={actions} agent={agent} save={edit.save} />
          </Composer>
          <div className="new-chips">
            <HostPicker state={state} value={host} onChange={move.pick} onAddHost={() => actions.go({ page: "hosts" })} />
            <span className="muted small agent-start-where">Works in {where}</span>
            {!online && host !== "local" && (
              <>
                <span className="spacer" />
                <span className="muted small agent-start-offline" role="status">
                  {hostName(state, host)} is offline
                </span>
              </>
            )}
          </div>
          {move.confirm}
          {(error || edit.error) && (
            <div className="small automation-message" role="alert">
              {error ?? edit.error}
            </div>
          )}
          {agent.setup && (
            <>
              <div className="agent-suggestions" role="group" aria-label="Ideas">
                {FIRST_IDEAS.map((q) => (
                  <button type="button" key={q} className="btn-quiet" disabled={sending || !online} onClick={() => void send(q, [])}>
                    <span>{q}</span>
                    <span aria-hidden="true">↗</span>
                  </button>
                ))}
              </div>
              <div className="agent-start-foot">
                <button type="button" className="btn-text" onClick={() => setSlackOpen(true)}>
                  <Icon d={SLACK_MARK} size={13} />
                  Add it to Slack
                </button>
                <span className="spacer" />
                <button type="button" className="btn-text" onClick={discard}>
                  Discard
                </button>
              </div>
            </>
          )}
          {slackOpen && <SlackSetup state={state} actions={actions} agent={agent} onClose={() => setSlackOpen(false)} />}
        </div>
      </div>
    </div>
  );
}
