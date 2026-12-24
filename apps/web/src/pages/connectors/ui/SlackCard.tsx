import { type ReactNode, useEffect, useState } from "react";
import { allowedSummary, mySteps, SyncBar, slackImportConversations, slackStatus, withoutMateDms } from "@/entities/slack";
import { type Actions, hostName, type SlackAppOp, type State } from "@/entities/yard";
import { SlackSetup, TokenField } from "@/features/slack-setup";
import type { SlackChannel, SlackMe, SlackSync, SlackView } from "@/shared/api";
import { Icon, SLACK_MARK } from "@/shared/ui";

const APPS = "https://api.slack.com/apps";

export function SlackCard({ state, actions }: { state: State; actions: Actions }) {
  const view = state.slack;
  const [confirm, setConfirm] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState("");
  const selected = state.agents.find((a) => a.id === editing);
  if (!view) return null;
  const permissions = (
    <>
      {selected && <SlackSetup state={state} actions={actions} agent={selected} onClose={() => setEditing("")} />}
      <ul className="connector-list">
        {state.agents
          .filter((a) => view.agentApps?.[a.id]?.step === "ready")
          .map((a) => (
            <li className="connector" key={a.id}>
              <div className="connector-row">
                <span className="connector-name">{a.name}</span>
                <button type="button" className="btn btn-small" aria-label={`Manage access for ${a.name}`} onClick={() => setEditing(a.id)}>
                  Manage access
                </button>
              </div>
            </li>
          ))}
        {!!view.allowed.length && <li className="connector small muted">Global access on this host. Each mate can override it.</li>}
        {view.allowed.map((p) => (
          <AllowedRow key={p.id} person={p} onRemove={() => actions.slack("slack.disallow", { user: p.id })} />
        ))}
        {!view.allowed.length && (
          <li className="connector">
            <div className="connector-row">
              <span className="connector-id">
                <span className="dot connector-dot-pending" aria-hidden="true" />
                <span className="connector-name">Who can request tool use</span>
              </span>
            </div>
            <p className="muted small slack-hint">{allowedSummary(view)}</p>
          </li>
        )}
      </ul>
    </>
  );
  if (!view.personalInbox) {
    return (
      <section className="host-card slack-card" aria-label="Slack">
        <header className="connectors-card-head">
          <span className="connector-account-icon connector-account-slack" aria-hidden="true">
            #
          </span>
          <div className="connector-account-name">
            <strong>Slack for mates</strong>
            <span className="small muted">Connect a bot from its mate’s settings.</span>
          </div>
          <button type="button" className="btn btn-small manage-mates" onClick={() => actions.go({ page: "agents" })}>
            Manage mates
          </button>
        </header>
        {permissions}
      </section>
    );
  }
  const sync = state.slackSync;
  const from = state.slackFrom;
  const me = from ? (view.hosts?.[from]?.me ?? null) : view.me;
  const status = slackStatus(from ? { ...view, me } : view);
  const conversationCount = withoutMateDms(slackImportConversations(state.slackInbox), state.agents, state.slack?.agentApps).length;
  const attention = !from && me?.state === "error";
  return (
    <section className={`host-card slack-card ${attention ? "connectors-card-attention" : ""}`} aria-label="Slack">
      <header className="connectors-card-head">
        <span className="connector-account-icon connector-account-slack" aria-hidden="true">
          #
        </span>
        <div className="connector-account-name">
          <strong>Slack</strong>
          <span className={`small ${status.tone === "bad" ? "bad" : "muted"} slack-status-line`}>{status.line}</span>
        </div>
        <span className={`connector-account-state slack-state-${status.tone}`} role="status">
          {status.label}
        </span>
        {attention && (
          <button type="button" className="btn btn-small" onClick={() => actions.slack("slack.me.retry")}>
            Retry
          </button>
        )}
      </header>
      {me?.step !== "ready" && <ConnectMe view={view} actions={actions} />}
      {me?.step === "ready" && <Channels actions={actions} sync={sync} open={choosing} setOpen={setChoosing} autoImport={!!me.autoImport} />}
      {me?.step === "ready" && <FilesRow me={me} actions={actions} on={from ? hostName(state, from) : null} />}
      {me?.step === "ready" && sync?.first && !sync.seen && !sync.running && !sync.error && (
        <div className="row slack-import-summary">
          <span role="status">
            {conversationCount} {conversationCount === 1 ? "conversation" : "conversations"} synced from the last 60 days.
          </span>
          <button type="button" className="btn-text btn-small" onClick={actions.slackSyncSeen}>
            Dismiss import summary
          </button>
        </div>
      )}
      <PostingAsYou view={view} state={state} />
      {permissions}
      {from && (
        <footer className="connector-card-footer">
          <span className="muted small">Connected on {hostName(state, from)}, and shown in every window that reaches it. Disconnect it there.</span>
        </footer>
      )}
      {me && !from && (
        <footer className="connector-card-footer">
          <span className="muted small slack-tokens">{[me.userToken, me.appToken].filter(Boolean).join(" · ") || me.teamName}</span>
          <span className="slack-footer-actions">
            <button
              type="button"
              className={`btn-text btn-small ${confirm ? "bad" : ""}`}
              onClick={(e) => {
                if (!confirm) setConfirm(true);
                else if (e.detail < 2) actions.slackApp("slack.me.remove", {});
              }}
              onBlur={() => setConfirm(false)}
              aria-label={confirm ? "Confirm disconnecting your Slack" : "Disconnect your Slack"}
            >
              {confirm ? "Confirm: forget it and delete its app" : "Disconnect"}
            </button>
          </span>
        </footer>
      )}
    </section>
  );
}

function Channels({
  actions,
  sync,
  open,
  setOpen,
  autoImport,
}: {
  actions: Actions;
  sync: SlackSync | null;
  open: boolean;
  setOpen(open: boolean): void;
  autoImport: boolean;
}) {
  const [list, setList] = useState<SlackChannel[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    setError(null);
    const r = await actions.slackChannels();
    if (r.error) setError(r.error);
    else setList(r.channels ?? []);
  };
  const flip = async (c: SlackChannel) => {
    setBusy(c.id);
    const r = await actions.slackImport(c.id, !c.imported);
    setBusy(null);
    if (r.error) setError(r.error);
    else setList((l) => l?.map((x) => (x.id === c.id ? { ...x, imported: !c.imported } : x)) ?? null);
  };
  const [importing, setImporting] = useState(false);
  const importAll = async () => {
    if (importing || !list) return;
    setImporting(true);
    setError(null);
    for (const c of list.filter((x) => !x.imported)) {
      const r = await actions.slackImport(c.id, true);
      if (r.error) {
        setError(r.error);
        break;
      }
      setList((l) => l?.map((x) => (x.id === c.id ? { ...x, imported: true } : x)) ?? null);
    }
    setImporting(false);
  };
  const [auto, setAuto] = useState(autoImport);
  const [autoBusy, setAutoBusy] = useState(false);
  useEffect(() => setAuto(autoImport), [autoImport]);
  const flipAuto = async () => {
    setAutoBusy(true);
    setError(null);
    const r = await actions.slackAutoImport(!auto);
    setAutoBusy(false);
    if (r.error) setError(r.error);
    else setAuto(!auto);
  };
  const words = query.toLowerCase().trim();
  const shown = (list ?? []).filter((c) => !words || c.name.toLowerCase().includes(words));
  const imported = (list ?? []).filter((c) => c.imported).length;
  useEffect(() => {
    if (open && !list) void load();
  }, [open]);
  const loading = !!sync?.running;
  return (
    <ul className="connector-list slack-channels">
      <li className="connector">
        <div className="connector-row">
          <span className="connector-id">
            <span className="dot connector-dot-connected" aria-hidden="true" />
            <span className="connector-name">Direct messages</span>
            <span className="muted small connector-via">all of them, new ones too</span>
          </span>
          <span className="connector-side">
            {loading && sync && (
              <span className="connector-status slack-sync-status" role="status">
                {sync.first ? (sync.total ? `Importing ${sync.done} of ${sync.total}` : "Finding your conversations") : "Catching up"}
                {sync.first && <SyncBar done={sync.done} total={sync.total} />}
              </span>
            )}
            {!loading && sync?.error && (
              <button type="button" className="btn btn-small" onClick={actions.slackSyncRetry}>
                Try again
              </button>
            )}
          </span>
        </div>
        {!loading && sync?.error && (
          <p className="small automation-reason" role="alert">
            The import stopped: {sync.error}
          </p>
        )}
      </li>
      <li className="connector">
        <div className="connector-row">
          <span className="connector-id">
            <span className={`dot ${imported ? "connector-dot-connected" : "dot-spacer"}`} aria-hidden="true" />
            <span className="connector-name">Channels</span>
            <span className="muted small connector-via">{list ? (imported ? `${imported} imported` : "none imported") : "only the ones you import"}</span>
          </span>
          <span className="connector-side">
            {open && importing && (
              <span className="muted small" role="status">
                Importing…
              </span>
            )}
            {open && !importing && list?.some((c) => !c.imported) && (
              <button type="button" className="btn-text slack-import-all" onClick={() => void importAll()}>
                Import all
              </button>
            )}
            <button type="button" className="btn btn-small" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? "Done" : "Choose channels"}
            </button>
          </span>
        </div>
        {open && (
          <div className="slack-channel-picker">
            <div className="slack-auto-import">
              <span className="slack-channel-name">
                Import new channels
                <span className="muted small"> · ones you join from now on come in by themselves</span>
              </span>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={auto}
                aria-label="Import new channels automatically"
                disabled={autoBusy}
                onClick={() => void flipAuto()}
              >
                <span className="switch-knob" />
              </button>
            </div>
            {list && list.length > 8 && (
              <input className="field" aria-label="Search channels" placeholder="Search channels" value={query} onChange={(e) => setQuery(e.target.value)} />
            )}
            {!list && !error && <p className="muted small">Loading your channels…</p>}
            {list && !list.length && <p className="muted small">You are in no channels.</p>}
            <ul className="slack-channel-list">
              {shown.map((c) => (
                <li key={c.id} className="slack-channel">
                  <span className="slack-channel-name">
                    {c.name}
                    {c.private && <span className="muted small"> · private</span>}
                    {c.imported && sync?.channels.includes(c.id) && <span className="muted small"> · importing its last 60 days…</span>}
                  </span>
                  <button
                    type="button"
                    className="switch"
                    role="switch"
                    aria-checked={c.imported}
                    aria-label={`Import ${c.name}`}
                    disabled={busy === c.id}
                    onClick={() => void flip(c)}
                  >
                    <span className="switch-knob" />
                  </button>
                </li>
              ))}
            </ul>
            {error && (
              <p className="small automation-reason" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
      </li>
    </ul>
  );
}

function FilesRow({ me, actions, on }: { me: SlackMe; actions: Actions; on: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (op: SlackAppOp, fields: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const r = await actions.slackApp(op, fields);
    setBusy(false);
    if (r.error) setError(r.error);
  };
  const origin = window.location.origin;
  return (
    <ul className="connector-list slack-files-row">
      <li className="connector">
        <div className="connector-row">
          <span className="connector-id">
            <span className={`dot ${me.files ? "connector-dot-connected" : "connector-dot-pending"}`} aria-hidden="true" />
            <span className="connector-name">Files, images and videos</span>
            <span className="muted small connector-via">
              {me.files ? "shown here, shared as you" : on ? `not allowed yet: allow them on ${on}` : "need your approval in Slack"}
            </span>
          </span>
          {!me.files && !on && !me.filesAsked && (
            <span className="connector-side">
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => void run("slack.me.files", { origin })}>
                Allow files
              </button>
            </span>
          )}
        </div>
        {!me.files && !on && me.filesAsked && (
          <div className="slack-channel-picker slack-files-approve">
            {me.authorizeUrl ? (
              <>
                <p className="small">Your Slack app now asks for files. Approve it again in Slack, signed in as yourself.</p>
                <div className="row slack-alt">
                  <a className="btn-primary login-open" href={me.authorizeUrl} target="_blank" rel="noopener noreferrer">
                    Approve in Slack
                  </a>
                  <button type="button" className="btn-text" disabled={busy} onClick={() => void run("slack.me.files", { origin })}>
                    New link
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="small">
                  Your Slack app now asks for files. Open its{" "}
                  <a href={`${APPS}/${me.appId}/install-on-team`} target="_blank" rel="noopener noreferrer">
                    Install App page
                  </a>
                  , choose Reinstall, then paste the User OAuth Token here.
                </p>
                <TokenField
                  label="User token"
                  placeholder="xoxp-…"
                  busy={busy}
                  button="Allow files"
                  onSubmit={(t) => void run("slack.me.userToken", { token: t })}
                />
              </>
            )}
          </div>
        )}
        {error && (
          <p className="small automation-reason" role="alert">
            {error}
          </p>
        )}
      </li>
    </ul>
  );
}

function AllowedRow({ person, onRemove }: { person: { id: string; name: string }; onRemove(): void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="connector">
      <div className="connector-row">
        <span className="connector-id">
          <span className="dot connector-dot-connected" aria-hidden="true" />
          <span className="connector-name">{person.name}</span>
          <span className="muted small connector-via">{person.id}</span>
        </span>
        <span className="connector-side">
          <span className="connector-status">Can request tool use</span>
          <button
            type="button"
            className={`btn-text btn-small ${confirm ? "bad" : ""}`}
            onClick={(e) => {
              if (!confirm) setConfirm(true);
              else if (e.detail < 2) onRemove();
            }}
            onBlur={() => setConfirm(false)}
            aria-label={confirm ? `Confirm removing ${person.name}` : `Remove ${person.name}`}
          >
            {confirm ? "Confirm" : "Remove"}
          </button>
        </span>
      </div>
    </li>
  );
}

function ConnectMe({ view, actions }: { view: SlackView; actions: Actions }) {
  const me = view.me;
  const workspaces = view.workspaces ?? [];
  const [other, setOther] = useState(false);
  const [paste, setPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const origin = window.location.origin;
  const run = async (op: SlackAppOp, fields: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const r = await actions.slackApp(op, fields);
    setBusy(false);
    if (r.error) setError(r.error);
  };
  const { steps, at } = mySteps(view);
  let body: ReactNode;
  if (!me && workspaces.length > 0 && !other) {
    body = (
      <>
        <p>Crew reads your direct messages and the channels you choose, as you, through a Slack app of your own. Choose the workspace:</p>
        <div className="slack-workspaces" role="group" aria-label="Slack workspaces">
          {workspaces.map((w) => (
            <button
              type="button"
              key={w.teamId}
              className="picker-item menu-item"
              disabled={busy}
              onClick={() => void run("slack.me.create", { teamId: w.teamId, origin })}
            >
              <Icon d={SLACK_MARK} size={14} />
              <span>{w.teamName}</span>
            </button>
          ))}
        </div>
        <div className="row slack-alt">
          <button type="button" className="btn-text" onClick={() => setOther(true)}>
            Another workspace
          </button>
        </div>
      </>
    );
  } else if (!me) {
    body = (
      <>
        <p>Crew reads your direct messages and the channels you choose, as you, through a Slack app of your own. Slack makes it from a configuration token:</p>
        <a className="btn login-open" href={APPS} target="_blank" rel="noopener noreferrer">
          Get config token
        </a>
        <ol className="login-steps">
          <li>In Slack app settings, find “Your App Configuration Tokens” and choose Generate Token.</li>
          <li>Select your workspace.</li>
          <li>Copy the Refresh Token (it starts with xoxe-) and paste it below.</li>
        </ol>
        <TokenField
          label="Configuration refresh token"
          placeholder="xoxe-…"
          busy={busy}
          button="Create my Slack app"
          onSubmit={(t) => void run("slack.grant", { token: t, me: true, origin })}
        />
      </>
    );
  } else if (me.step === "install" && me.authorizeUrl && !paste) {
    body = (
      <>
        <p>Your Slack app is made. Approve it in Slack, signed in as yourself. Then one token is left, here.</p>
        <a className="btn-primary login-open" href={me.authorizeUrl} target="_blank" rel="noopener noreferrer">
          Approve in Slack
        </a>
        <p className="muted small">
          The link works once, for 30 minutes. If your workspace needs an admin to approve new apps, Slack sends them your request; once they approve it, choose
          New link and approve again.
        </p>
        <div className="row slack-alt">
          <button type="button" className="btn-text" disabled={busy} onClick={() => void run("slack.me.authorize", { origin })}>
            New link
          </button>
          <button type="button" className="btn-text" onClick={() => setPaste(true)}>
            Paste your user token instead
          </button>
        </div>
      </>
    );
  } else if (me.step === "install") {
    body = (
      <>
        <p>Your Slack app is made. Install it in your workspace:</p>
        <ol className="login-steps">
          <li>
            Open its{" "}
            <a href={`${APPS}/${me.appId}/install-on-team`} target="_blank" rel="noopener noreferrer">
              Install App page
            </a>{" "}
            and choose Install to {me.teamName || "your workspace"}, then Allow.
          </li>
          <li>Copy the User OAuth Token (it starts with xoxp-) and paste it below.</li>
        </ol>
        <TokenField label="User token" placeholder="xoxp-…" busy={busy} button="Next" onSubmit={(t) => void run("slack.me.userToken", { token: t })} />
        {!me.canRedirect && <p className="muted small">Slack sends you back to Crew on its own once Crew has an https address.</p>}
      </>
    );
  } else {
    body = (
      <>
        <p>
          Approved. Last, Crew keeps a connection open to Slack, which takes an app-level token. Slack only makes those by hand, on the app's Basic Information
          page:
        </p>
        <a className="btn login-open" href={`${APPS}/${me.appId}/general`} target="_blank" rel="noopener noreferrer">
          Open Basic Information
        </a>
        <ol className="login-steps">
          <li>Under App-Level Tokens, choose Generate Token and Scopes.</li>
          <li>Name it crew, Add Scope connections:write, then Generate.</li>
          <li>Copy the token (it starts with xapp-) and paste it below.</li>
        </ol>
        <TokenField label="App-level token" placeholder="xapp-…" busy={busy} button="Connect" onSubmit={(t) => void run("slack.me.appToken", { token: t })} />
      </>
    );
  }
  return (
    <div className="slack-setup">
      <ol className="slack-progress" aria-label="Steps">
        {steps.map((label, i) => (
          <li key={label} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
      {body}
      {error && (
        <p className="small automation-reason" role="alert">
          {error}
        </p>
      )}
      <p className="muted small">Tokens stay on this host, readable by you alone.</p>
    </div>
  );
}

function PostingAsYou({ view, state }: { view: SlackView; state: State }) {
  const rows: { key: string; on: string; ok: boolean; why?: string }[] = [];
  const add = (key: string, on: string, post?: unknown, error?: string | null) => {
    if (post) rows.push({ key, on, ok: true });
    else if (error) rows.push({ key, on, ok: false, why: error });
  };
  add("here", "this Crew", view.ownerPost, view.ownerPostError);
  for (const [id, h] of Object.entries(view.hosts ?? {})) add(id, hostName(state, id), h.ownerPost, h.ownerPostError);
  if (!rows.length) return null;
  return (
    <ul className="connector-list slack-posting-as-you" aria-label="Prompts in Slack">
      {rows.map((r) => (
        <li key={r.key} className="connector">
          <div className="connector-row">
            <span className="connector-id">
              <span className={`dot ${r.ok ? "connector-dot-connected" : "connector-dot-needs-auth"}`} aria-hidden="true" />
              <span className="connector-name">Prompts to mates on {r.on}</span>
              <span className="muted small connector-via">{r.ok ? "post in Slack as you" : "post from the mate's app"}</span>
            </span>
          </div>
          {r.why && <p className="muted small slack-hint">{r.why}</p>}
        </li>
      ))}
    </ul>
  );
}
