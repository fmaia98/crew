// Signing a host in to GitHub: `gh`'s device login (yardd's github.rs), so
// cloning, pushing and pull requests work without opening a terminal.
import { useEffect, useRef, useState } from "react";
import { Icon, useEscape } from "./App";
import { ServiceTile } from "./ConnectorsPage";
import { hostName, hostOnline, loginKey, type Actions, type State } from "./store";

const CLOSE = "M18 6 6 18M6 6l12 12";
const DISMISSED = "crew.github-notice-dismissed";

export function GitHubRow({ state, actions, host }: { state: State; actions: Actions; host: string }) {
  const [open, setOpen] = useState(false);
  const github = state.engines[host]?.github;
  if (!github) return null;
  const on = github.loggedIn === true;
  return (
    <div className="engine-row github-row">
      <span className={`dot ${on ? "host-dot-ok" : "host-dot-busy"}`} aria-hidden="true" />
      <strong>GitHub</strong>
      <span className="muted small">
        {!github.installed ? "The GitHub CLI (gh) isn't installed" : on ? `connected${github.account ? ` as ${github.account}` : ""}` : github.error ?? "not connected"}
      </span>
      {github.installed && (
        <span className="engine-actions">
          <button className="btn engine-login" onClick={() => setOpen(true)}>{on ? "Change account" : "Connect GitHub"}</button>
        </span>
      )}
      {open && <GitHubDialog state={state} actions={actions} host={host} onClose={() => setOpen(false)} />}
    </div>
  );
}

const GITHUB = { id: "github", name: "GitHub", brand: "github" };
const ABOUT = "Clone, push and open pull requests in every session";

/** Where the Connectors page lists GitHub, or null: a host without `gh`, or a
 *  search for something else. It is the host's login, not an MCP server, so it
 *  is not among the services an account lists. */
export function githubSection(state: State, host: string, query: string): "connected" | "available" | null {
  const github = state.engines[host]?.github;
  if (!github?.installed || !hostOnline(state, host)) return null;
  const q = query.trim().toLowerCase();
  if (q && !`github ${ABOUT} ${github.account ?? ""}`.toLowerCase().includes(q)) return null;
  return github.loggedIn ? "connected" : "available";
}

export function GitHubCard({ state, actions, host }: { state: State; actions: Actions; host: string }) {
  const [open, setOpen] = useState(false);
  const github = state.engines[host]?.github;
  const dialog = open && <GitHubDialog state={state} actions={actions} host={host} onClose={() => setOpen(false)} />;
  if (!github?.loggedIn) {
    return (
      <>
        <div className="cx-avail" role="group" aria-label="GitHub">
          <ServiceTile service={GITHUB} size="md" />
          <span className="cx-avail-text"><strong>GitHub</strong><span className="muted small">{github?.error ?? ABOUT}</span></span>
          <button className="btn btn-small" aria-haspopup="dialog" aria-label="Connect GitHub" onClick={() => setOpen(true)}>Connect</button>
        </div>
        {dialog}
      </>
    );
  }
  return (
    <>
      <article className="cx-card" aria-label="GitHub">
        <div className="cx-top">
          <ServiceTile service={GITHUB} />
          <span className="cx-state cx-state-ok">Connected</span>
        </div>
        <h3 className="cx-name">GitHub</h3>
        <p className="cx-desc muted">{ABOUT}</p>
        <div className="cx-foot">
          <span className="cx-where muted small">{github.account ?? hostName(state, host)}</span>
          <span className="spacer" />
          <button className="btn btn-small" aria-haspopup="dialog" onClick={() => setOpen(true)}>Change account</button>
        </div>
      </article>
      {dialog}
    </>
  );
}

/** On the new-session page, until the host is connected or the owner says no. */
export function GitHubNotice({ state, actions, host }: { state: State; actions: Actions; host: string }) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED) === "1");
  const github = state.engines[host]?.github;
  // The dialog stays to say it worked, though the notice's reason is gone.
  const needed = !dismissed && hostOnline(state, host) && github?.installed && github.loggedIn === false;
  if (!needed && !open) return null;
  return (
    <>
      {needed && (
        <div className="engine-notice">
          <span className="engine-notice-text">Connect GitHub on {hostName(state, host)} to clone, push and open pull requests.</span>
          <span className="spacer" />
          <button className="btn-text" onClick={() => { localStorage.setItem(DISMISSED, "1"); setDismissed(true); }}>Not now</button>
          <button className="btn-primary" onClick={() => setOpen(true)}>Connect GitHub</button>
        </div>
      )}
      {open && <GitHubDialog state={state} actions={actions} host={host} onClose={() => setOpen(false)} />}
    </>
  );
}

function GitHubDialog({ state, actions, host, onClose }: { state: State; actions: Actions; host: string; onClose(): void }) {
  const machine = hostName(state, host);
  const current = state.logins[loginKey(host, "github")];
  // What was there before this dialog opened belongs to an older login.
  const before = useRef(current);
  const login = current === before.current ? undefined : current;
  const [copied, setCopied] = useState(false);
  const start = () => {
    before.current = current;
    actions.login(host, "github");
  };
  useEffect(start, []);
  const done = login?.state === "done";
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(onClose, 1500);
    return () => clearTimeout(timer);
  }, [done]);
  const close = () => {
    if (!done && login?.state !== "failed") actions.loginCancel(host, "github");
    onClose();
  };
  useEscape(true, close);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(login?.code ?? "");
      setCopied(true);
    } catch {
      /* the code stays selectable */
    }
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Connect GitHub">
        <header className="modal-head">
          <h2>Connect GitHub on {machine}</h2>
          <span className="spacer" />
          <button className="btn-icon" aria-label="Close" onClick={close}><Icon d={CLOSE} size={14} /></button>
        </header>
        {login?.state === "code" ? (
          <>
            <ol className="login-steps"><li>Copy this code:</li></ol>
            <div className="login-code">
              <code>{login.code}</code>
              <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
            </div>
            <ol className="login-steps" start={2}>
              <li><a className="btn-primary login-open" href={login.url} target="_blank" rel="noreferrer">Open GitHub</a></li>
              <li>Enter the code and approve.</li>
            </ol>
            <p className="muted small">This closes by itself once you've approved. The code expires after 15 minutes.</p>
          </>
        ) : done ? (
          <p className="login-done">GitHub is connected on {machine}.</p>
        ) : login?.state === "failed" ? (
          <>
            <p className="bad">{login.error || "The login did not finish."}</p>
            <div className="row"><button className="btn-primary" onClick={start}>Try again</button></div>
          </>
        ) : (
          <p className="muted">Asking GitHub for a code…</p>
        )}
      </div>
    </div>
  );
}
