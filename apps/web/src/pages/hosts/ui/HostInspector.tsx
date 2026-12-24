import { useState } from "react";
import { type Actions, accountsOn, hostName, hostOnline, type State } from "@/entities/yard";
import { explainHostError, HOST_STATE_LABEL, hostState } from "@/features/host-status";
import { type Engine, hostOf } from "@/shared/api";
import { gb, pct } from "@/shared/lib";
import { Cloud } from "@/shared/ui";
import { SessionRows } from "@/widgets/session-list";
import type { AccountActions } from "../model/accountActions";
import { Engines } from "./Engines";
import { InstallLog } from "./InstallLog";
import { PressureHistory } from "./PressureHistory";
import { QueuePolicy } from "./QueuePolicy";
import { RemoveHost } from "./RemoveHost";
import { Sparkline } from "./Sparkline";

export function HostInspector({
  state,
  actions,
  id,
  onLogin,
  accountActions,
  initialTab = "sessions",
}: {
  state: State;
  actions: Actions;
  id: string;
  initialTab?: "sessions" | "engines" | "system";
  onLogin(engine: Engine): void;
  accountActions: AccountActions;
}) {
  const [tab, setTab] = useState<"sessions" | "engines" | "system">(initialTab);
  const entry = state.hosts.find((h) => h.id === id);
  const status = hostState(state, id);
  const host = status === "down" || status === "connecting" ? undefined : state.host[id];
  const sessions = Object.values(state.sessions).filter((s) => hostOf(s) === id);
  const active = sessions.filter(
    (s) => s.status === "running" || s.status === "needs_approval" || s.status === "queued" || host?.sessions?.some((u) => u.id === s.id),
  );
  const install = state.installs[id];
  const problem = entry && status === "down" ? explainHostError(entry) : null;
  const name = hostName(state, id);
  const engines = hostOnline(state, id) ? state.engines[id] : undefined;
  const count = active.length;
  return (
    <section className="host-inspector" aria-label={`${name} details`}>
      <div className="host-inspector-heading">
        <h2>{name}</h2>
        {entry && <Cloud size={13} />}
        <span className="spacer" />
        <span className={`small host-state-${status}`}>{HOST_STATE_LABEL[status]}</span>
      </div>
      {install && (install.running || !install.ok || status !== "ok") && <InstallLog install={install} machine={name} />}
      {problem && !install?.running && (
        <div className="host-problem">
          <strong>{problem.title}</strong>
          {problem.hint && <p className="muted small">{problem.hint}</p>}
          {problem.install && entry?.kind === "ssh" && (
            <button type="button" className="btn" onClick={() => actions.installHost(id)}>
              Install Crew on {name}
            </button>
          )}
          {entry?.error && problem.title !== entry.error && (
            <details>
              <summary>Details</summary>
              <code>{entry.error}</code>
            </details>
          )}
        </div>
      )}
      {status === "connecting" && <p className="muted">Opening the SSH tunnel…</p>}
      <div className="focused-tabs" role="tablist" aria-label="Host details">
        {(
          [
            ["sessions", `Sessions${count ? ` · ${count}` : ""}`],
            ["engines", "Engine logins"],
            ["system", "System"],
          ] as const
        ).map(([key, label]) => (
          <button
            type="button"
            className="tab"
            key={key}
            id={`host-tab-${key}`}
            role="tab"
            aria-selected={tab === key}
            aria-controls="host-panel"
            onClick={() => setTab(key)}
            onKeyDown={(e) => {
              const keys = ["sessions", "engines", "system"] as const;
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
              e.preventDefault();
              const next = e.key === "Home" ? "sessions" : e.key === "End" ? "system" : keys[(keys.indexOf(key) + (e.key === "ArrowRight" ? 1 : 2)) % 3];
              setTab(next);
              document.getElementById(`host-tab-${next}`)?.focus();
            }}
            tabIndex={tab === key ? 0 : -1}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="host-inspector-panel" id="host-panel" role="tabpanel" aria-labelledby={`host-tab-${tab}`}>
        {tab === "sessions" && (
          <>
            {host ? (
              <SessionRows state={state} actions={actions} sessions={active} empty={`Nothing running on ${name}`} />
            ) : (
              <p className="muted">{hostOnline(state, id) ? "Waiting for session activity…" : "Session activity is available when this host reconnects."}</p>
            )}
            <button type="button" className="btn-text" onClick={() => actions.go({ page: "sessions" })}>
              View all sessions →
            </button>
          </>
        )}
        {tab === "engines" && (
          <>
            {engines ? (
              <Engines
                engines={engines}
                accounts={accountsOn(state, id)}
                accountActions={accountActions}
                errorCount={state.errorCount}
                connected={state.connected && hostOnline(state, id)}
                onLogin={onLogin}
              />
            ) : (
              <p className="muted">{hostOnline(state, id) ? "Checking engine logins…" : "Engine logins are available when this host reconnects."}</p>
            )}
            <button type="button" className="btn-text" onClick={() => actions.go({ page: "subscriptions" })}>
              View subscription usage →
            </button>
          </>
        )}
        {tab === "system" && (
          <>
            <dl className="host-system">
              <div>
                <dt>Connection</dt>
                <dd>{entry ? entry.destination || entry.url : "This machine"}</dd>
              </div>
              <div>
                <dt>Session capacity</dt>
                <dd>{host?.pressure || HOST_STATE_LABEL[status]}</dd>
              </div>
              {host && (
                <div>
                  <dt>Processor</dt>
                  <dd>
                    {host.cores} cores · load {host.load.toFixed(1)}
                  </dd>
                </div>
              )}
              {!!host?.swapTotal && (
                <div>
                  <dt>Swap</dt>
                  <dd>
                    {gb(host.swapUsed ?? 0)} of {gb(host.swapTotal)} GB used
                  </dd>
                </div>
              )}
            </dl>
            {host && (
              <>
                <div className="stat-grid">
                  <Stat
                    label="CPU"
                    value={host.cpu}
                    big={pct(host.cpu)}
                    detail={`load ${host.load.toFixed(1)} of ${host.cores}`}
                    warn={host.load > host.cores}
                  />
                  <Stat
                    label="Memory"
                    value={host.memTotal ? (host.memUsed / host.memTotal) * 100 : 0}
                    big={`${gb(host.memUsed)} GB`}
                    detail={`of ${gb(host.memTotal)} GB`}
                  />
                  <Stat
                    label="Disk"
                    value={host.diskTotal ? (host.diskUsed / host.diskTotal) * 100 : 0}
                    big={`${gb(host.diskUsed)} GB`}
                    detail={`of ${gb(host.diskTotal)} GB`}
                  />
                </div>
                <Sparkline values={host.cpuHistory ?? []} />
                <QueuePolicy host={host} />
                <PressureHistory state={state} actions={actions} id={id} host={host} />
              </>
            )}
            {entry && (
              <RemoveHost
                onConfirm={() => actions.removeHost(id)}
                onUpdate={entry.kind === "ssh" && host && !install?.running ? () => actions.installHost(id) : undefined}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Stat({ label, value, big, detail, warn }: { label: string; value: number; big: string; detail: string; warn?: boolean }) {
  return (
    <div className={`stat ${warn ? "warn" : ""}`}>
      <span className="muted small">{label}</span>
      <span className="stat-big">{big}</span>
      <div className="bar-track" aria-hidden="true">
        <div className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
      <span className="muted small">{detail}</span>
    </div>
  );
}
