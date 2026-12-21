// Putting an agent in Slack as an app of its own, so people @mention it by
// name, step by step as Orca's bots do: a configuration token once per
// workspace, the agent's app made from it, the install approved in Slack
// (which comes back to Crew on its own when it has an https address),
// then one app-level token for its Socket Mode connection. A public address
// for Slack's events (YARD_SLACK_PUBLIC_URL, opt-in, not offered here) drops
// that last step. yardd's slack.rs does the work; this dialog only shows the
// steps it still needs. The owner's own Slack, on the Connectors page, goes
// the same way with an app of his (SlackCard.tsx).
import { useEffect, useMemo, useState } from "react";
import type { Agent, SlackAgentApp, SlackAppMember } from "./protocol";
import type { Actions, SlackAppOp, State } from "./store";
import { Icon, PERMISSIONS } from "./App";
import { hostSlack, matchingMembers, setupSteps, tokensNeeded } from "./slack";
import { agentHost } from "./agents";

/** Slack, drawn as the hash of its logo. */
export const SLACK_MARK = "M9.5 4.5v15M14.5 4.5v15M4.5 9.5h15M4.5 14.5h15";
const CLOSE = "M6 6l12 12M18 6L6 18";
const APPS = "https://api.slack.com/apps";

/** Where the agent's app stands, in words. */
export function slackConnection(s: SlackAgentApp | undefined): string | null {
  if (!s || s.step !== "ready") return null;
  if (s.state === "connected") return "Connected";
  if (s.state === "error") return `Not connected: ${s.error ?? "Slack refused the connection"}`;
  if (s.state === "events") return `Slack sends its messages to ${s.eventsUrl}`;
  return "Connecting…";
}

export function TokenField({ label, placeholder, busy, button, onSubmit }: { label: string; placeholder: string; busy: boolean; button: string; onSubmit(token: string): void }) {
  const [token, setToken] = useState("");
  const id = `slack-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <form
      className="slack-token"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim()) onSubmit(token.trim());
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="login-code">
        <input id={id} type="password" autoComplete="off" spellCheck={false} value={token} placeholder={placeholder} onChange={(e) => setToken(e.target.value)} />
        <button className="btn-primary" type="submit" disabled={busy || !token.trim()}>
          {busy ? "Working…" : button}
        </button>
      </div>
    </form>
  );
}

/** Load the directory once per dialog, only after a search starts. Client-side
 *  filtering keeps typing responsive while Slack returns later pages. */
function useSlackMembers(actions: Actions, agentId: string, started: boolean) {
  const [people, setPeople] = useState<SlackAppMember[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    if (!started) return;
    let live = true;
    const load = async () => {
      let cursor = "";
      const seen = new Set<string>();
      const directory = new Map<string, SlackAppMember>();
      do {
        const page = await actions.slackAppPeople(agentId, cursor);
        if (!live) return;
        if (page.error || !page.people || seen.has(page.nextCursor)) return setStatus("error");
        seen.add(page.nextCursor);
        for (const person of page.people) directory.set(person.id, person);
        setPeople([...directory.values()]);
        cursor = page.nextCursor;
      } while (cursor);
      setStatus("ready");
    };
    void load();
    return () => { live = false; };
  }, [actions, agentId, started]);
  return { people, status };
}

function SlackAccess({ agent, app, actions }: { agent: Agent; app: SlackAgentApp; actions: Actions }) {
  const [member, setMember] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  const [byId, setById] = useState(false);
  const [started, setStarted] = useState(false);
  const { people, status } = useSlackMembers(actions, agent.id, started);
  const matches = useMemo(() => byId ? [] : matchingMembers(people, member), [byId, people, member]);
  if (!app.allowed) return <p className="small muted">Update this mate’s host to manage individual Slack permissions.</p>;
  const save = async (user: string, permission?: string) => {
    setRemoving("");
    setBusy(true);
    setError("");
    const result = await actions.slackApp(permission ? "slack.app.allow" : "slack.app.disallow", { agentId: agent.id, user, permission });
    setBusy(false);
    if (result.error) setError(result.error);
    return !result.error;
  };
  const level = PERMISSIONS.find((p) => p.id === agent.permission)?.label;
  return (
    <section className="slack-access" aria-label="Slack access">
      <strong>Who can use {agent.name}</strong>
      <p className="small muted">
        {app.ownerName || "The installer"} keeps this mate’s permissions ({level}).
        Each teammate gets the lower of their setting and the mate’s. Others need approval for tools.
      </p>
      {app.allowed.map((person) => (
        <div className="row" key={person.id}>
          <span className="slack-member">
            <strong>{person.name}</strong>
            <span className="small muted">{[person.name !== person.id && person.id, person.inherited && "Global"].filter(Boolean).join(" · ")}</span>
          </span>
          <select className="btn btn-small" aria-label={`Permission for ${person.id}`} disabled={busy} value={person.permission}
            onChange={(e) => void save(person.id, e.target.value)}>
            {PERMISSIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <button className={`btn-text btn-small ${removing === person.id ? "bad" : ""}`} disabled={busy}
            aria-label={removing === person.id ? `Confirm removing ${person.name}` : `Remove ${person.name}`}
            onBlur={() => setRemoving("")}
            onClick={(e) => {
              if (removing !== person.id) setRemoving(person.id);
              else if (e.detail < 2) void save(person.id);
            }}>
            {removing === person.id ? "Confirm" : "Remove"}
          </button>
        </div>
      ))}
      {app.allowed.some((p) => p.permission === "full") && (
        <p className="small muted">Full access can run commands with this mate’s credentials without asking.</p>
      )}
      <form className="slack-token" onSubmit={async (e) => {
        e.preventDefault();
        if (!byId) return;
        const id = member.trim().toUpperCase();
        if (!/^[UW][A-Z0-9]{2,19}$/.test(id)) return setError("Paste a Slack member ID from the person’s Slack profile.");
        if (app.allowed?.some((p) => p.id === id)) return setError("Already listed. Change their permission above.");
        if (id && await save(id, "plan")) setMember("");
      }}>
        <div className="row">
          <label className="small" htmlFor="slack-member">{byId ? "Slack member ID" : "Search Slack members"}</label>
          <span className="spacer" />
          <button className="btn-text note-link" type="button" disabled={busy}
            onClick={() => { setById(!byId); setMember(""); setError(""); }}>
            {byId ? "Search by name" : "Use member ID"}
          </button>
        </div>
        <div className="login-code">
          <input id="slack-member" type={byId ? "text" : "search"} placeholder={byId ? "U0123ABCD" : "Name or @handle"}
            disabled={busy} autoComplete="off" spellCheck={false} value={member}
            onChange={(e) => { if (!byId) setStarted(true); setMember(e.target.value); setError(""); }} />
          {byId && <button className="btn-primary" type="submit" disabled={busy || !member.trim()}>{busy ? "Saving…" : "Add read-only"}</button>}
        </div>
        {!byId && member.trim() && (
          <div className="slack-matches" aria-live="polite">
            {matches.slice(0, 8).map((person) => (
              <div className="row" key={person.id}>
                <span className="slack-member" id={`member-${person.id}`}>
                  <strong>{person.name}</strong>
                  <span className="small muted">
                    {[person.realName !== person.name && person.realName, person.handle && `@${person.handle}`, person.id].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {app.allowed?.some((p) => p.id === person.id) ? <span className="small muted">Already added</span> : (
                  <button className="btn btn-small" type="button" disabled={busy} aria-describedby={`member-${person.id}`}
                    onClick={async () => { if (await save(person.id, "plan")) setMember(""); }}>
                    Add read-only
                  </button>
                )}
              </div>
            ))}
            {status === "loading" && <span className="small muted">Searching Slack…</span>}
            {status === "error" && <span className="small muted">Couldn’t load all members. Use a member ID instead.</span>}
            {status === "ready" && !matches.length && <span className="small muted">No matching members.</span>}
            {matches.length > 8 && <span className="small muted">Showing 8 of {matches.length}. Type more to narrow the list.</span>}
          </div>
        )}
      </form>
      {error && <p className="small automation-reason" role="alert">{error}</p>}
    </section>
  );
}

export function SlackSetup({ state, actions, agent, onClose }: { state: State; actions: Actions; agent: Agent; onClose(): void }) {
  // The app is made and runs on the agent's own host: that host's
  // workspaces and addresses count (`hostSlack`).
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
  // The install comes back to this page's address when Slack may be sent
  // there, else to another https address Crew has.
  const origin = window.location.origin;
  const create = (teamId: string) => run("slack.app.create", { teamId, origin });
  // A new workspace's token, and the agent's app there, in one step.
  const grant = (token: string) => run("slack.grant", { token, origin });
  const handle = s?.handle || agent.name.toLowerCase();
  const http = s ? !!s.eventsUrl : !!view?.publicUrl;
  const onlyOne = tokensNeeded(view) === 1;
  const settings = s ? `${APPS}/${s.appId}/general` : APPS;

  let title = `Add ${agent.name} to Slack`;
  let body: React.ReactNode;
  if (!s && (addWorkspace || workspaces.length === 0)) {
    body = (
      <>
        <p>
          {agent.name} gets its own Slack app, named after it, so people can @mention it in a channel or message it directly. Slack makes the app from a configuration token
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
            <button key={w.teamId} className="picker-item menu-item" disabled={busy} onClick={() => void create(w.teamId)}>
              <Icon d={SLACK_MARK} size={14} />
              <span>{w.teamName}</span>
            </button>
          ))}
        </div>
        <button className="btn-text" onClick={() => setAddWorkspace(true)}>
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
          <p className="muted small">The link works once, for 30 minutes. Sign in to Slack as yourself there. If your workspace needs an admin to approve new apps, {agent.name} joins once they do.</p>
          <div className="row slack-alt">
            <button className="btn-text" disabled={busy} onClick={() => void run("slack.app.authorize", { origin })}>
              New link
            </button>
            <button className="btn-text" onClick={() => setPaste(true)}>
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
          Installed. Last, {agent.name} keeps its own connection open to Slack, which takes an app-level token. Slack only makes those by hand, on the app's Basic Information page:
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
          {s.teamName ? ` in ${s.teamName}` : ""}. Mention @{handle} in any channel it is in, or message it directly; it answers in the thread. Add it to a channel with /invite @{handle}.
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
        <form className="slack-watch-filter" onSubmit={(e) => { e.preventDefault(); void saveWatchFilter(); }}>
          <label className="small">
            Only watch messages containing
              <input className="field" value={watchFilter} onChange={(e) => setWatchFilter(e.target.value)} maxLength={200} />
          </label>
          <button className="btn btn-small" disabled={watchBusy || watchFilter.trim() === (agent.watchFilter ?? "")}>Save filter</button>
          <p className="muted small">Leave blank to watch all messages. The filter ignores letter case.</p>
        </form>
        <div className="row slack-alt">
          {confirmRemove ? (
            <>
              <span className="muted small">Its Slack app is deleted.</span>
              <button className="btn danger" disabled={busy} onClick={() => void run("slack.app.remove", {})}>
                Remove from Slack
              </button>
              <button className="btn-text" onClick={() => setConfirmRemove(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button className="btn-text danger" onClick={() => setConfirmRemove(true)}>
              Remove from Slack
            </button>
          )}
          <span className="spacer" />
          <button className="btn-primary" onClick={onClose}>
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
          <button className="btn-icon" aria-label="Close" onClick={onClose}>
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

