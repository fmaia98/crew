import { type ReactNode, useState } from "react";
import { agentHost } from "@/entities/agent";
import { hostSlack, setupSteps, tokensNeeded } from "@/entities/slack";
import type { Actions, SlackAppOp, State } from "@/entities/yard";
import type { Agent, SlackAgentApp } from "@/shared/api";
import { Icon, SLACK_MARK } from "@/shared/ui";
import { APPS } from "../config/apps";
import { SlackAccess } from "./SlackAccess";
import { TokenField } from "./TokenField";

const CLOSE = "M6 6l12 12M18 6L6 18";

export function slackConnection(s: SlackAgentApp | undefined): string | null {
  if (s?.step !== "ready") return null;
  if (s.state === "connected") return "Connected";
  if (s.state === "error") return `Not connected: ${s.error ?? "Slack refused the connection"}`;
  if (s.state === "events") return `Slack sends its messages to ${s.eventsUrl}`;
  return "Connecting…";
}

export function SlackSetup({ state, actions, agent, onClose }: { state: State; actions: Actions; agent: Agent; onClose(): void }) {
  const view = hostSlack(state.slack, agentHost(agent));
  const s = state.slack?.agentApps?.[agent.id];
  const workspaces = view?.workspaces ?? [];
  const [addWorkspace, setAddWorkspace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paste, setPaste] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchFilter, setWatchFilter] = useState(agent.watchFilter ?? "");
  const saveWatchFilter = async () => {
    setWatchBusy(true);
    setError(null);
    const r = await actions.saveAgent({ id: agent.id, watchFilter: watchFilter.trim() });
    setWatchBusy(false);
    if (r.error) setError(r.error);
  };
  const setWatch = async (on: boolean) => {
    setWatchBusy(true);
    setError(null);
    const r = await actions.saveAgent({ id: agent.id, watchOff: !on });
    setWatchBusy(false);
    if (r.error) setError(r.error);
  };
  const run = async (op: SlackAppOp, fields: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const r = await actions.slackApp(op, { agentId: agent.id, ...fields });
    setBusy(false);
    if (r.error) setError(r.error);
    return r;
  };
  const origin = window.location.origin;
  const create = (teamId: string) => run("slack.app.create", { teamId, origin });
  const grant = (token: string) => run("slack.grant", { token, origin });
  const handle = s?.handle || agent.name.toLowerCase();
  const http = s ? !!s.eventsUrl : !!view?.publicUrl;
  const onlyOne = tokensNeeded(view) === 1;
  const settings = s ? `${APPS}/${s.appId}/general` : APPS;

  let title = `Add ${agent.name} to Slack`;
  let body: ReactNode;
  if (!s && (addWorkspace || workspaces.length === 0)) {
    body = (
      <>
        <p>
          {agent.name} gets its own Slack app, named after it, so people can @mention it in a channel or message it directly. Slack makes the app from a
          configuration token
          {onlyOne ? ", the only token it takes:" : ":"}
        </p>
        <a className="btn login-open" href={APPS} target="_blank" rel="noopener noreferrer">
          Get config token
        </a>
        <ol className="login-steps">
          <li>In Slack app settings, find “Your App Configuration Tokens” and choose Generate Token.</li>
          <li>Select the workspace for your mate.</li>
          <li>Copy the Refresh Token (it starts with xoxe-) and paste it below.</li>
        </ol>
        <TokenField label="Configuration refresh token" placeholder="xoxe-…" busy={busy} button="Create Slack app" onSubmit={(t) => void grant(t)} />
        <p className="muted small">Crew keeps this token on this machine and renews it, so your next mates in this workspace need one click.</p>
      </>
    );
  } else if (!s) {
    body = (
      <>
        <p>Choose a Slack workspace. {agent.name} gets its own app there, named after it.</p>
        <div className="slack-workspaces" role="group" aria-label="Slack workspaces">
          {workspaces.map((w) => (
            <button type="button" key={w.teamId} className="picker-item menu-item" disabled={busy} onClick={() => void create(w.teamId)}>
              <Icon d={SLACK_MARK} size={14} />
              <span>{w.teamName}</span>
            </button>
          ))}
        </div>
        <button type="button" className="btn-text" onClick={() => setAddWorkspace(true)}>
          Add another workspace
        </button>
      </>
    );
  } else if (s.step === "install") {
    const installPage = `${APPS}/${s.appId}/install-on-team`;
    const pasted = (
      <>
        <ol className="login-steps">
          <li>
            Open its{" "}
            <a href={installPage} target="_blank" rel="noopener noreferrer">
              Install App page
            </a>{" "}
            and choose Install to {s.teamName || "your workspace"}, then Allow.
          </li>
          <li>Copy the Bot User OAuth Token (it starts with xoxb-) and paste it below.</li>
        </ol>
        <TokenField label="Bot token" placeholder="xoxb-…" busy={busy} button="Next" onSubmit={(t) => void run("slack.app.botToken", { token: t })} />
      </>
    );
    body =
      s.authorizeUrl && !paste ? (
        <>
          <p>Your Slack app is ready. Approve it in Slack{http ? `: then ${agent.name} is in Slack.` : ". Then one token is left, here."}</p>
          <a className="btn-primary login-open" href={s.authorizeUrl} target="_blank" rel="noopener noreferrer">
            Approve in Slack
          </a>
          <p className="muted small">
            The link works once, for 30 minutes. Sign in to Slack as yourself there. If your workspace needs an admin to approve new apps, {agent.name} joins
            once they do.
          </p>
          <div className="row slack-alt">
            <button type="button" className="btn-text" disabled={busy} onClick={() => void run("slack.app.authorize", { origin })}>
              New link
            </button>
            <button type="button" className="btn-text" onClick={() => setPaste(true)}>
              Paste its bot token instead
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Your Slack app is ready. Install it in your workspace:</p>
          {pasted}
          {!s.canRedirect && <p className="muted small">Slack sends you back to Crew on its own once Crew has an https address.</p>}
        </>
      );
  } else if (s.step === "appToken") {
    body = (
      <>
        <p>
          Installed. Last, {agent.name} keeps its own connection open to Slack, which takes an app-level token. Slack only makes those by hand, on the app's
          Basic Information page:
        </p>
        <a className="btn login-open" href={settings} target="_blank" rel="noopener noreferrer">
          Open Basic Information
        </a>
        <ol className="login-steps">
          <li>Under App-Level Tokens, choose Generate Token and Scopes.</li>
          <li>Name it crew, Add Scope connections:write, then Generate.</li>
          <li>Copy the token (it starts with xapp-) and paste it below.</li>
        </ol>
        <TokenField label="App-level token" placeholder="xapp-…" busy={busy} button="Connect" onSubmit={(t) => void run("slack.app.appToken", { token: t })} />
      </>
    );
  } else {
    title = `${agent.name} is in Slack`;
    const connection = slackConnection(s);
    body = (
      <>
        <p>
          Installed by {s.ownerName || "you"}
          {s.teamName ? ` in ${s.teamName}` : ""}. Mention @{handle} in any channel it is in, or message it directly; it answers in the thread. Add it to a
          channel with /invite @{handle}.
        </p>
        <p className={`slack-connection small ${s.state === "connected" ? "is-live" : ""}`}>
          <span className="slack-dot" aria-hidden="true" />
          {connection}
        </p>
        {s.syncError && (
          <>
            <p className="small automation-reason" role="status">
              Slack still shows {agent.name}'s old name or picture: {s.syncError}
            </p>
            <TokenField label="New configuration refresh token" placeholder="xoxe-…" busy={busy} button="Update Slack" onSubmit={(t) => void grant(t)} />
          </>
        )}
        <SlackAccess key={`${agent.id}:${s.appId}`} agent={agent} app={s} actions={actions} />
        <label className="slack-watch small">
          <input type="checkbox" checked={!agent.watchOff} disabled={watchBusy} onChange={(e) => void setWatch(e.target.checked)} />
          <span>Watch the channels it is in</span>
        </label>
        <p className="muted small">
          {agent.watchOff
            ? `${agent.name} only hears @mentions, direct messages and replies in its threads. New messages in its channels don't reach it.`
            : `New messages and alerts in every channel ${agent.name} is in reach it as a batch to triage read-only, and it asks you before acting. Add @${handle} to a channel to watch it.`}{" "}
          It can @mention anyone it is talking with.
        </p>
        <form
          className="slack-watch-filter"
          onSubmit={(e) => {
            e.preventDefault();
            void saveWatchFilter();
          }}
        >
          <label className="small">
            Only watch messages containing
            <input className="field" value={watchFilter} onChange={(e) => setWatchFilter(e.target.value)} maxLength={200} />
          </label>
          <button type="submit" className="btn btn-small" disabled={watchBusy || watchFilter.trim() === (agent.watchFilter ?? "")}>
            Save filter
          </button>
          <p className="muted small">Leave blank to watch all messages. The filter ignores letter case.</p>
        </form>
        <div className="row slack-alt">
          {confirmRemove ? (
            <>
              <span className="muted small">Its Slack app is deleted.</span>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void run("slack.app.remove", {})}>
                Remove from Slack
              </button>
              <button type="button" className="btn-text" onClick={() => setConfirmRemove(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="btn-text danger" onClick={() => setConfirmRemove(true)}>
              Remove from Slack
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </>
    );
  }
  const steps = setupSteps(view, s);
  const at = !s ? 0 : s.step === "install" ? 1 : s.step === "appToken" ? 2 : steps.length;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal slack-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <Icon d={SLACK_MARK} size={16} />
          <h2>{title}</h2>
          <span className="spacer" />
          <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}>
            <Icon d={CLOSE} size={14} />
          </button>
        </header>
        {at < steps.length && (
          <ol className="slack-progress" aria-label="Steps">
            {steps.map((label, i) => (
              <li key={label} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
                {label}
              </li>
            ))}
          </ol>
        )}
        {body}
        {error && (
          <p className="small automation-reason" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
