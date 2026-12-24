import { type ReactNode, useEffect, useRef, useState } from "react";
import { accountName, DEFAULT_ACCOUNT, ENGINE_ACCOUNT, ENGINE_LABEL, ENGINE_LOGIN, ENGINE_NAME } from "@/entities/engine";
import { type Actions, accountsOn, hostName, loginKey, type State } from "@/entities/yard";
import type { Engine, LoginProvider, LoginState } from "@/shared/api";
import { useEscape } from "@/shared/lib";
import { CHECK, CLOSE, Icon } from "@/shared/ui";

export function LoginDialog(props: { state: State; actions: Actions; host: string; engine: Engine; account?: string; onClose(): void }) {
  const { state, actions, host, engine, onClose } = props;
  const account = props.account ?? DEFAULT_ACCOUNT;
  const which = account === DEFAULT_ACCOUNT ? ENGINE_LABEL[engine] : `${ENGINE_LABEL[engine]} (${accountName(accountsOn(state, host), engine, account)})`;
  const current = state.logins[loginKey(host, engine, account)];
  const before = useRef(current);
  const login = current === before.current ? undefined : current;
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [checkedFrom, setCheckedFrom] = useState<LoginState | undefined>();
  const machine = hostName(state, host);
  const finished = login?.state === "done";
  useEffect(() => {
    actions.login(host, engine, account);
  }, []);
  useEffect(() => {
    if (!finished) return;
    const timer = setTimeout(onClose, 1500);
    return () => clearTimeout(timer);
  }, [finished]);
  const close = () => {
    if (!finished && login?.state !== "failed") actions.loginCancel(host, engine, account);
    onClose();
  };
  useEscape(true, close);
  const retry = () => {
    before.current = state.logins[loginKey(host, engine, account)];
    setCode("");
    actions.login(host, engine, account);
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  let body: ReactNode;
  if (!login || login.state === "starting" || login.state === "cancelled") {
    body = <p className="muted">Starting the login on {machine}…</p>;
  } else if (login.state === "terminal") {
    body = (
      <>
        <p>
          {engine === "antigravity"
            ? `Run this in a terminal on ${machine} and sign in with Google:`
            : `Run this in a terminal on ${machine}, then choose Log in with Google:`}
        </p>
        <div className="login-code login-command">
          <code>{login.command}</code>
          <button type="button" className="btn" onClick={() => copy(login.command ?? ENGINE_LOGIN[engine])}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        {login.instructions && <p className="muted small">{login.instructions}</p>}
        <p className="muted small">
          {engine === "antigravity" ? "Antigravity CLI" : "Gemini CLI"} keeps the login on that machine. After signing in, check it here.
        </p>
        {checkedFrom && checkedFrom !== login && (
          <p className="small warn" role="status">
            Still not logged in on {machine}. Finish signing in there, then check again.
          </p>
        )}
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            setCheckedFrom(login);
            actions.login(host, engine, account);
          }}
        >
          Check login
        </button>
      </>
    );
  } else if (login.state === "providers") {
    body = <ProviderPicker providers={login.providers ?? []} onPick={(provider, method) => actions.loginChoose(host, provider, method, account)} />;
  } else if (login.state === "key") {
    body = (
      <form
        className="login-key"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) actions.loginCode(host, engine, code.trim(), account);
        }}
      >
        <label className="muted small" htmlFor="login-key">
          {login.label || "API key"} for {login.provider}. OpenCode keeps it in its own files on {machine}; Crew does not.
        </label>
        <div className="login-code">
          <input
            id="login-key"
            autoFocus
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Paste the key"
            spellCheck={false}
            autoComplete="off"
          />
          <button className="btn-primary" type="submit" disabled={!code.trim()}>
            Save
          </button>
        </div>
      </form>
    );
  } else if (login.state === "checking" && engine === "opencode") {
    body = <p className="muted">Checking with OpenCode on {machine}…</p>;
  } else if (login.state === "code") {
    body = (
      <>
        <ol className="login-steps">
          <li>
            Open{" "}
            <a href={login.url} target="_blank" rel="noreferrer">
              {login.url}
            </a>{" "}
            {engine === "opencode"
              ? `and sign in to ${login.provider ?? "the provider"}.`
              : `and sign in with your ${ENGINE_ACCOUNT[engine] ?? ENGINE_NAME[engine]} account.`}
          </li>
          {login.code ? <li>Enter this code:</li> : login.instructions ? <li>{login.instructions}</li> : null}
        </ol>
        {login.code && (
          <div className="login-code">
            <code>{login.code}</code>
            <button type="button" className="btn" onClick={() => copy(login.code ?? "")}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}
        <p className="muted small">
          {engine === "codex"
            ? "This closes by itself once you've entered the code. It expires after 15 minutes."
            : "This closes by itself once you've signed in."}
        </p>
      </>
    );
  } else if (login.state === "url" || login.state === "checking") {
    const checking = login.state === "checking";
    body = (
      <>
        <ol className="login-steps">
          <li>
            <a className="btn-primary login-open" href={login.url} target="_blank" rel="noreferrer">
              Open the sign-in page
            </a>
          </li>
          <li>
            {engine === "opencode"
              ? login.instructions || "Sign in and copy the code the page shows."
              : "Sign in with your Claude account and copy the code it shows."}
          </li>
          <li>Paste it here:</li>
        </ol>
        <form
          className="login-code"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) actions.loginCode(host, engine, code.trim(), account);
          }}
        >
          <input
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Code from the sign-in page"
            spellCheck={false}
            autoComplete="off"
            disabled={checking}
            aria-label="Code from the sign-in page"
          />
          <button className="btn-primary" type="submit" disabled={checking || !code.trim()}>
            {checking ? "Checking…" : "Log in"}
          </button>
        </form>
      </>
    );
  } else if (login.state === "done") {
    body = (
      <p className="login-done">
        <Icon d={CHECK} /> {engine === "opencode" ? `OpenCode can use the provider on ${machine}.` : `${which} is logged in on ${machine}.`}
      </p>
    );
  } else {
    body = (
      <>
        <p className="bad">{login.error || "The login did not finish."}</p>
        <div className="row">
          <button type="button" className="btn-primary" onClick={retry}>
            Try again
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Log in to ${which}`}>
        <header className="modal-head">
          <h2>
            Log in to {which} on {machine}
          </h2>
          <span className="spacer" />
          <button type="button" className="btn-icon" aria-label="Close" onClick={close}>
            <Icon d={CLOSE} size={14} />
          </button>
        </header>
        {body}
      </div>
    </div>
  );
}

function ProviderPicker({ providers, onPick }: { providers: LoginProvider[]; onPick(provider: string, method: number): void }) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = providers.filter((p) => words.every((w) => `${p.name} ${p.id}`.toLowerCase().includes(w))).slice(0, 80);
  const pick = (p: LoginProvider) => (p.methods.length === 1 ? onPick(p.id, p.methods[0].index) : setOpen(open === p.id ? null : p.id));
  return (
    <>
      <p className="muted small">Pick a provider for OpenCode to use. Its key or sign-in stays in OpenCode's own files.</p>
      <input
        className="import-filter provider-filter"
        autoFocus
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter providers"
        aria-label="Filter providers"
        spellCheck={false}
      />
      {rows.length === 0 ? (
        <p className="muted">No provider matches.</p>
      ) : (
        <ul className="provider-list">
          {rows.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="picker-item provider-row"
                aria-expanded={p.methods.length > 1 ? open === p.id : undefined}
                onClick={() => pick(p)}
              >
                <span>{p.name}</span>
                <span className="muted small">{p.connected ? "added" : p.methods.length > 1 ? `${p.methods.length} ways in` : p.methods[0]?.label}</span>
              </button>
              {open === p.id && (
                <div className="provider-methods">
                  {p.methods.map((m) => (
                    <button type="button" key={m.index} className="btn" onClick={() => onPick(p.id, m.index)}>
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
