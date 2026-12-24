import { useEffect, useRef, useState } from "react";
import { AgentAvatar } from "@/entities/agent";
import {
  accountKey,
  accountText,
  type ConnectorAccount,
  connectorOn,
  displayName,
  entryFor,
  pickableConnectors,
  removable,
  type Service,
  ServiceTile,
  STATUS_LABEL,
  shortError,
  targetFor,
} from "@/entities/connector";
import { DEFAULT_ACCOUNT } from "@/entities/engine";
import { type Actions, hostName, mcpAuthKey, mcpKey, type State } from "@/entities/yard";
import type { Agent, Automation, Engine } from "@/shared/api";
import { useEscape } from "@/shared/lib";
import { Icon } from "@/shared/ui";
import { originHost } from "../lib/originHost";
import type { FlowProps } from "../model/flow";
import { AccountMark, OWN } from "./AccountMarks";
import { FlowPanel } from "./FlowPanel";

const CLOSE = "M18 6 6 18M6 6l12 12";

const CLOCK = "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z";

export function ServiceSheet(
  props: FlowProps & { service: Service; accounts: ConnectorAccount[]; onConnect(account: ConnectorAccount): void; onDone(): void; onRecheck(): void },
) {
  const { service, accounts, state, actions, host, flow } = props;
  useEscape(true, props.onDone);
  const sheet = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    sheet.current?.focus();
    return () => before?.focus?.();
  }, []);
  const tools = Math.max(0, ...service.entries.map((e) => e.server.tools));
  const origin = service.entries.find((e) => e.server.origin)?.server.origin ?? (service.known?.url ? new URL(service.known.url).origin : undefined);
  const facts = [
    origin && originHost(origin),
    tools > 0 && `${tools} ${tools === 1 ? "tool" : "tools"}`,
    service.entries.some((e) => e.server.appTools > 0) && "widgets",
  ].filter(Boolean);
  return (
    <div className="cx-sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onDone()}>
      <aside ref={sheet} className="cx-sheet" role="dialog" aria-modal="true" aria-label={service.name} tabIndex={-1}>
        <header className="cx-sheet-head">
          <ServiceTile service={service} size="xl" />
          <div className="cx-sheet-title">
            <h2>{service.name}</h2>
            {service.about && <p className="muted">{service.about}</p>}
            {facts.length > 0 && <p className="muted small">{facts.join(" · ")}</p>}
          </div>
          <button type="button" className="btn-icon" aria-label={`Close ${service.name}`} onClick={props.onDone}>
            <Icon d={CLOSE} size={14} />
          </button>
        </header>
        <div className="cx-sheet-scroll">
          <section className="cx-sheet-sec" aria-label="Accounts">
            <h3>Accounts on {hostName(state, host)}</h3>
            <p className="muted small">Each account signs in on its own. A session uses the account it runs on.</p>
            <ul className="cx-rows">
              {accounts.map((a) => (
                <AccountRow
                  key={accountKey(a)}
                  account={a}
                  service={service}
                  state={state}
                  actions={actions}
                  host={host}
                  busy={!!flow && flow.phase !== "done"}
                  onConnect={() => props.onConnect(a)}
                />
              ))}
            </ul>
            {flow && <FlowPanel {...props} />}
          </section>
          <WhoMayUse service={service} state={state} actions={actions} host={host} />
        </div>
        <footer className="cx-sheet-foot">
          <button type="button" className="btn-text btn-small" onClick={props.onRecheck}>
            Check again
          </button>
        </footer>
      </aside>
    </div>
  );
}

function AccountRow({
  account,
  service,
  state,
  actions,
  host,
  busy,
  onConnect,
}: {
  account: ConnectorAccount;
  service: Service;
  state: State;
  actions: Actions;
  host: string;
  busy: boolean;
  onConnect(): void;
}) {
  const entry = entryFor(service, account);
  const target = targetFor(service, account);
  const [confirm, setConfirm] = useState(false);
  const change = entry ? state.mcpChange[mcpAuthKey(host, account.engine, account.account, entry.server.name)] : undefined;
  const status = entry?.server.status;
  const via = account.signedOut ? "logged out" : entry ? displayName(entry.server).via : "not added";
  return (
    <li className="cx-row">
      <span className="cx-row-mark">
        <AccountMark account={account} size={15} />
      </span>
      <span className="cx-row-name">
        <strong>{account.engine === "crew" || account.account === DEFAULT_ACCOUNT ? account.engineName : account.name}</strong>
        <span className="muted small">
          {account.engine === "crew" ? "held by Crew" : account.account === DEFAULT_ACCOUNT ? via : `${account.engineName} · ${via}`}
        </span>
        {status === "failed" && entry?.server.error && <span className="bad small">{shortError(entry.server.error)}</span>}
        {change?.state === "failed" && <span className="bad small">{change.error}</span>}
      </span>
      {status && status !== "needs-auth" && <span className={`cx-row-state small cx-row-${status}`}>{STATUS_LABEL[status] ?? status}</span>}
      {(target?.kind === "auth" || target?.kind === "add") && (
        <button type="button" className="btn btn-small" disabled={busy} onClick={onConnect} aria-label={`Connect ${service.name} for ${accountText(account)}`}>
          Connect
        </button>
      )}
      {target?.kind === "open" && (
        <a className="btn btn-small" href={target.url} target="_blank" rel="noreferrer">
          Connect on ChatGPT
        </a>
      )}
      {target?.kind === "retry" && (
        <button type="button" className="btn btn-small" onClick={() => actions.mcpReconnect(host, account.engine, account.account, target.server)}>
          Retry
        </button>
      )}
      {entry &&
        removable(entry.server) &&
        (change?.state === "removing" ? (
          <span className="muted small">Removing…</span>
        ) : (
          <button
            type="button"
            className={`btn-text btn-small ${confirm ? "bad" : ""}`}
            onClick={(e) => {
              if (!confirm) setConfirm(true);
              else if (e.detail < 2) actions.mcpRemove(host, account.engine, account.account, entry.server.name);
            }}
            onBlur={() => setConfirm(false)}
            aria-label={confirm ? `Confirm removing ${service.name} from ${accountText(account)}` : `Remove ${service.name} from ${accountText(account)}`}
          >
            {confirm ? "Confirm" : "Remove"}
          </button>
        ))}
    </li>
  );
}

const accountOfRun = (engine: Engine, account: string | undefined) =>
  OWN.includes(engine) ? { engine, account: account || DEFAULT_ACCOUNT } : { engine: "crew" as const, account: DEFAULT_ACCOUNT };

function WhoMayUse({ service, state, actions, host }: { service: Service; state: State; actions: Actions; host: string }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const agents = state.agents.filter((a) => (a.host ?? "local") === host && !a.setup);
  const automations = state.automations[host] ?? [];
  if (!agents.length && !automations.length) return null;
  const row = (id: string, who: { engine: Engine; account?: string; mcp?: string[] | null }, save: (mcp: string[]) => Promise<{ error?: string }>) => {
    const acct = accountOfRun(who.engine, who.account);
    const names = service.entries.filter((e) => accountKey(e.account) === accountKey(acct)).map((e) => e.server.name);
    const picked = who.mcp ?? null;
    const on = names.some((n) => connectorOn(picked, n));
    const toggle = async () => {
      const all = pickableConnectors(state.mcp[mcpKey(host, acct.engine, acct.account)]?.servers, picked);
      const now = picked ?? all.filter((n) => connectorOn(null, n));
      setSaving(id);
      setError(null);
      const r = await save(on ? now.filter((n) => !names.includes(n)) : [...now, ...names.filter((n) => !now.includes(n))]);
      setSaving(null);
      if (r.error) setError(r.error);
    };
    return { names, on, toggle };
  };
  return (
    <section className="cx-sheet-sec" aria-label="Who may use it">
      <h3>Who may use it</h3>
      <p className="muted small">Your own sessions always can. Mates and automations only when switched on here.</p>
      <ul className="cx-rows">
        {agents.map((a: Agent) => {
          const r = row(a.id, a, (mcp) => actions.saveAgent({ id: a.id, mcp }));
          return (
            <li key={a.id} className="cx-row">
              <AgentAvatar agent={a} size="sm" still />
              <span className="cx-row-name">
                <strong>{a.name}</strong>
                <span className="muted small">{r.names.length ? "Agent" : "Agent · not on its account"}</span>
              </span>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={r.on}
                aria-label={`${a.name} may use ${service.name}`}
                disabled={!r.names.length || saving === a.id}
                onClick={r.toggle}
              >
                <span className="switch-knob" />
              </button>
            </li>
          );
        })}
        {automations.map((a: Automation) => {
          const r = row(a.id, a, (mcp) => actions.saveAutomation(host, { ...a, mcp }));
          return (
            <li key={a.id} className="cx-row">
              <span className="cx-row-mark">
                <Icon d={CLOCK} size={14} />
              </span>
              <span className="cx-row-name">
                <strong>{a.name}</strong>
                <span className="muted small">{r.names.length ? "Automation" : "Automation · not on its account"}</span>
              </span>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={r.on}
                aria-label={`${a.name} may use ${service.name}`}
                disabled={!r.names.length || saving === a.id}
                onClick={r.toggle}
              >
                <span className="switch-knob" />
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="bad small" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
