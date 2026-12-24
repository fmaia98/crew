import { useEffect, useMemo, useState } from "react";
import { type Actions, hostName, type State } from "@/entities/yard";
import type { Automation, SessionMeta } from "@/shared/api";
import { Cloud, Icon, MenuButton, PLUS } from "@/shared/ui";
import { AutomationCard } from "./AutomationCard";

const live = (s: SessionMeta) => s.status === "running" || s.status === "needs_approval" || s.status === "queued";

function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

export function AutomationsPage({ state, actions }: { state: State; actions: Actions }) {
  const working = useMemo(() => Object.values(state.sessions).some((s) => !!s.automation && live(s)), [state.sessions]);
  const now = useNow(working ? 1000 : 15_000);
  const hosts = ["local", ...state.hosts.map((h) => h.id)];
  const groups = hosts.map((host) => ({ host, list: state.automations[host] ?? [] })).filter((g) => g.list.length > 0);
  const grid = (host: string, list: Automation[]) => (
    <div className="automation-grid">
      {list.map((a) => (
        <AutomationCard key={`${host}/${a.id}`} state={state} actions={actions} host={host} a={a} now={now} />
      ))}
    </div>
  );
  return (
    <div className="hosts automations">
      <header className="bar">
        <MenuButton />
        <h1>Automations</h1>
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => actions.go({ page: "automation", host: "local", id: "new" })}>
          <Icon d={PLUS} size={13} />
          New automation
        </button>
      </header>
      <div className="scroll">
        <div className="hosts-inner automation-list">
          {groups.length === 0 && (
            <div className="host-empty">
              <span>
                <strong>No automations yet</strong>
                <span className="muted small">
                  An automation starts a session on a schedule, in its own worktree. Its runs archive themselves and are listed here instead of the sidebar.
                </span>
              </span>
            </div>
          )}
          {groups.length === 1 && grid(groups[0].host, groups[0].list)}
          {groups.length > 1 &&
            groups.map(({ host, list }) => (
              <section key={host} className="automation-host" aria-label={hostName(state, host)}>
                <h2 className="automation-host-name">
                  {hostName(state, host)}
                  {host !== "local" && <Cloud size={13} />}
                </h2>
                {grid(host, list)}
              </section>
            ))}
        </div>
      </div>
    </div>
  );
}
