import { useEffect, useRef, useState } from "react";
import { type Actions, hostName, type State } from "@/entities/yard";
import { LoginDialog } from "@/features/engine-login";
import { MobileSetup } from "@/features/mobile-setup";
import type { Engine } from "@/shared/api";
import { phoneTargets } from "@/shared/lib";
import { CLOUD, Icon, MenuButton, PLUS } from "@/shared/ui";
import type { AccountActions } from "../model/accountActions";
import { AddHost } from "./AddHost";
import { HostInspector } from "./HostInspector";
import { HostSummary } from "./HostSummary";

export function Hosts({ state, actions }: { state: State; actions: Actions }) {
  const [adding, setAdding] = useState(false);
  const route = state.route.page === "hosts" ? state.route : null;
  const [selected, setSelected] = useState(route?.host ?? "local");
  const id = selected === "local" || state.hosts.some((h) => h.id === selected) ? selected : "local";
  const [login, setLogin] = useState<{ host: string; engine: Engine; account?: string } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    if (!reveal) return;
    const heading = page.current?.querySelector<HTMLElement>(".host-inspector-heading");
    if (heading && heading.getBoundingClientRect().bottom > window.innerHeight) heading.scrollIntoView({ block: "start" });
  }, [reveal]);
  const [arrival, setArrival] = useState(0);
  const firstRoute = useRef(route);
  useEffect(() => {
    if (!route || route === firstRoute.current) return;
    if (route.host) setSelected(route.host);
    if (route.host || route.tab) {
      setArrival((n) => n + 1);
      setReveal((n) => n + 1);
    }
  }, [route]);
  const accountActions: AccountActions = {
    login: (engine, account) => setLogin({ host: id, engine, account }),
    add: (engine, name) => actions.addAccount(id, engine, name),
    remove: (account) => actions.removeAccount(id, account),
  };
  return (
    <div className="hosts servers">
      <header className="bar">
        <MenuButton />
        <h1>Hosts</h1>
        <span className="spacer" />
        {!adding && (
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            <Icon d={PLUS} size={13} />
            Add host
          </button>
        )}
      </header>
      <div className="scroll">
        <div className="focused-page" ref={page}>
          <MobileSetup
            mobile={state.mobile}
            targets={phoneTargets(
              [
                { id: "local", name: hostName(state, "local"), mobile: state.mobile },
                ...state.hosts.map((h) => ({ id: h.id, name: h.name, mobile: state.hostMobile[h.id] })),
              ],
              location.origin,
            )}
          />
          {adding && (
            <AddHost actions={actions} hosts={state.hosts} errorCount={state.errorCount} connected={state.connected} onDone={() => setAdding(false)} />
          )}
          <div className="focused-hosts" aria-label="Choose a host">
            {["local", ...state.hosts.map((h) => h.id)].map((h) => (
              <HostSummary
                key={h}
                state={state}
                id={h}
                selected={h === id}
                onSelect={() => {
                  setSelected(h);
                  setReveal((n) => n + 1);
                }}
              />
            ))}
          </div>
          <HostInspector
            key={`${id}:${arrival}`}
            initialTab={route?.host === undefined || route.host === id ? route?.tab : undefined}
            state={state}
            actions={actions}
            id={id}
            onLogin={(engine) => setLogin({ host: id, engine })}
            accountActions={accountActions}
          />
          {state.hosts.length === 0 && !adding && (
            <button type="button" className="btn-quiet host-empty" onClick={() => setAdding(true)}>
              <Icon d={CLOUD} />
              <span>
                <strong>Run sessions on another machine</strong>
                <span className="muted small">Add a server or desktop you reach over SSH.</span>
              </span>
            </button>
          )}
        </div>
      </div>
      {login && <LoginDialog state={state} actions={actions} host={login.host} engine={login.engine} account={login.account} onClose={() => setLogin(null)} />}
    </div>
  );
}
