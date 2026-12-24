import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
  accountKey,
  accountText,
  availablePage,
  availableToAdd,
  type ConnectorAccount,
  type ConnectTarget,
  groupServices,
  KNOWN,
  knownFor,
  type Service,
  type ServiceSection,
  searchServices,
  sectionOf,
  serviceAccounts,
  serviceId,
  shortError,
  targetFor,
} from "@/entities/connector";
import { accountChoices, DEFAULT_ACCOUNT, ENGINE_NAME, loadHost } from "@/entities/engine";
import { type Actions, accountsOn, hostName, hostOnline, mcpAuthKey, mcpKey, type State } from "@/entities/yard";
import { hostOf, type SessionMeta } from "@/shared/api";
import { Icon, MenuButton, PLUS, REFRESH, SelectPicker } from "@/shared/ui";
import type { Ask, Flow } from "../model/flow";
import { AccountMark, HELD, OWN } from "./AccountMarks";
import { OwnServer } from "./OwnServer";
import { AvailableCard, ServiceCard } from "./ServiceCard";
import { ServiceSheet } from "./ServiceSheet";
import { SlackCard } from "./SlackCard";

const SEARCH = "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-3.5-3.5";

const accountOfSession = (s: SessionMeta) => (OWN.includes(s.engine) ? `${s.engine}\n${s.account || DEFAULT_ACCOUNT}` : `crew\n${DEFAULT_ACCOUNT}`);

export function ConnectorsPage({ state, actions }: { state: State; actions: Actions }) {
  const hosts = ["local", ...state.hosts.map((h) => h.id)];
  const [pickedHost, setHost] = useState(loadHost);
  const host = hosts.includes(pickedHost) ? pickedHost : hosts[0];
  const online = hostOnline(state, host);
  const engines = state.engines[host];

  const accounts = useMemo<ConnectorAccount[]>(() => {
    const own = OWN.filter((engine) => engines?.[engine]?.installed !== false).flatMap((engine) =>
      accountChoices(accountsOn(state, host), engine).map((a) => {
        const login = a.id === DEFAULT_ACCOUNT ? engines?.[engine] : engines?.accounts?.[a.id];
        return { engine, account: a.id, name: a.name, engineName: ENGINE_NAME[engine], signedOut: login?.loggedIn === false };
      }),
    );
    const held = HELD.filter((engine) => engines?.[engine]?.installed);
    return held.length
      ? [
          ...own,
          {
            engine: "crew" as const,
            account: DEFAULT_ACCOUNT,
            name: held.map((e) => ENGINE_NAME[e]).join(", "),
            engineName: held.map((e) => ENGINE_NAME[e]).join(" · "),
          },
        ]
      : own;
  }, [engines, state.accounts[host]]);

  const [scope, setScope] = useState("all");
  const shown = useMemo(() => accounts.filter((a) => scope === "all" || accountKey(a) === scope), [accounts, scope]);
  const keyOf = (a: ConnectorAccount) => mcpKey(host, a.engine, a.account);

  const [recheck, setRecheck] = useState<string[]>([]);
  const listable = useMemo(() => accounts.filter((a) => !a.signedOut), [accounts]);
  const loading = listable.some((a) => recheck.includes(keyOf(a)) || state.mcp[keyOf(a)]?.loading);
  const [refreshInventory, setRefreshInventory] = useState<State["mcp"] | null>(null);
  useEffect(() => {
    if (!loading || !online) setRefreshInventory(null);
    if (!online) setRecheck([]);
  }, [loading, online]);
  const inventory = refreshInventory ?? state.mcp;
  useEffect(() => {
    if (!online) return;
    const busy = new Set(listable.filter((a) => state.mcp[keyOf(a)]?.loading).map((a) => a.engine));
    const started = new Set<string>();
    for (const account of listable) {
      const key = keyOf(account);
      if (busy.has(account.engine) || (state.mcp[key] && !recheck.includes(key))) continue;
      busy.add(account.engine);
      started.add(key);
      actions.mcpStatus(host, account.engine, account.account);
    }
    if (recheck.some((key) => started.has(key))) setRecheck((keys) => keys.filter((key) => !started.has(key)));
  }, [actions, host, online, listable, state.mcp, recheck]);

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [flows, setFlows] = useState<Record<string, Flow>>({});
  useEffect(() => {
    setFlows({});
    setOpen(null);
    setScope("all");
    setRecheck([]);
    setRefreshInventory(null);
  }, [host]);

  const listed = useMemo(
    () => groupServices(shown.map((account) => ({ account, servers: inventory[keyOf(account)]?.servers ?? [] }))),
    [host, shown, inventory],
  );
  const asks = useMemo<Ask[]>(
    () =>
      Object.values(state.sessions)
        .filter((session) => hostOf(session) === host)
        .flatMap((session) =>
          (session.needsConnector ?? [])
            .filter((c) => !c.outcome)
            .map((c) => {
              const known = knownFor({ name: c.service, source: "user" });
              return { session, requestId: c.requestId, id: known?.id ?? serviceId(c.service), name: known?.name ?? c.service };
            }),
        ),
    [host, state.sessions],
  );
  const services = useMemo(() => {
    const asked = asks.map((a): Service => {
      const known = KNOWN.find((k) => k.id === a.id);
      return { id: a.id, name: a.name, about: "", brand: known?.brand, known, entries: [] };
    });
    const byId = new Map<string, Service>();
    for (const service of [...listed, ...asked, ...availableToAdd(listed), ...Object.values(flows).map((f) => f.service)]) {
      if (!byId.has(service.id)) byId.set(service.id, service);
    }
    return [...byId.values()];
  }, [listed, asks, flows]);
  const found = searchServices(services, query);
  const sectionFor = (s: Service): ServiceSection =>
    flows[s.id]?.section ?? (asks.some((a) => a.id === s.id) ? "needs" : s.entries.length ? sectionOf(s) : "available");
  const inSection = (section: ServiceSection) => found.filter((s) => sectionFor(s) === section);

  const startable = (s: Service) =>
    shown
      .filter((a) => inventory[keyOf(a)]?.servers)
      .map((a) => targetFor(s, a))
      .filter((t): t is ConnectTarget => !!t && (t.kind === "auth" || t.kind === "add"));
  const start = (s: Service, only?: ConnectorAccount) => {
    const targets = startable(s).filter((t) => !only || accountKey(t.account) === accountKey(only));
    if (!targets.length) return;
    setFlows((f) => ({ ...f, [s.id]: { service: s, section: sectionFor(s), targets, phase: targets.length > 1 ? "pick" : "run", at: 0, skipped: [] } }));
  };
  const patch = (id: string, change: Partial<Flow> | null) =>
    setFlows((f) => {
      if (!f[id]) return f;
      if (!change) {
        const { [id]: _gone, ...rest } = f;
        return rest;
      }
      return { ...f, [id]: { ...f[id], ...change } };
    });

  const finished = (id: string, flow: Flow) => {
    const on = new Set(flow.targets.map((t) => accountKey(t.account)));
    for (const a of asks)
      if (a.id === id && !a.session.agent && on.has(accountOfSession(a.session))) actions.connectorResolve(a.session.id, a.requestId, a.name, "connected");
    patch(id, { phase: "done", step: undefined });
  };
  useEffect(() => {
    for (const [id, flow] of Object.entries(flows)) {
      if (flow.phase !== "run") continue;
      const t = flow.targets[flow.at];
      if (!t) {
        finished(id, flow);
        continue;
      }
      const key = mcpAuthKey(host, t.account.engine, t.account.account, t.server);
      if (!flow.step) {
        if (t.kind === "add") actions.mcpAdd(host, t.account.engine, t.account.account, t.server, t.url);
        else actions.mcpAuth(host, t.account.engine, t.account.account, t.server);
        patch(id, { step: t.kind === "add" ? "add" : "auth" });
      } else if (flow.step === "add" && state.mcpChange[key]?.state === "done") {
        actions.mcpChangeClear(host, t.account.engine, t.account.account, t.server);
        actions.mcpAuth(host, t.account.engine, t.account.account, t.server);
        patch(id, { step: "auth" });
      } else if (flow.step === "auth" && state.mcpAuth[key]?.state === "done") {
        actions.mcpAuthClear(host, t.account.engine, t.account.account, t.server);
        if (flow.at + 1 < flow.targets.length) patch(id, { at: flow.at + 1, step: undefined });
        else finished(id, flow);
      }
    }
  }, [flows, state.mcpAuth, state.mcpChange, host]);

  const flowProps = (s: Service) => ({
    flow: flows[s.id],
    state,
    actions,
    host,
    onPick: (key: string) =>
      patch(s.id, { skipped: flows[s.id].skipped.includes(key) ? flows[s.id].skipped.filter((k) => k !== key) : [...flows[s.id].skipped, key] }),
    onContinue: () => patch(s.id, { phase: "run", targets: flows[s.id].targets.filter((t) => !flows[s.id].skipped.includes(accountKey(t.account))) }),
    onRetry: () => patch(s.id, { step: undefined }),
    onSkip: () =>
      patch(s.id, flows[s.id].at + 1 < flows[s.id].targets.length ? { at: flows[s.id].at + 1, step: undefined } : { phase: "done", step: undefined }),
    onClose: () => {
      const f = flows[s.id];
      const t = f?.targets[f.at];
      if (t && f.phase === "run") {
        actions.mcpAuthClear(host, t.account.engine, t.account.account, t.server);
        actions.mcpChangeClear(host, t.account.engine, t.account.account, t.server);
      }
      patch(s.id, null);
    },
  });
  const cardProps = (s: Service) => ({
    service: s,
    accounts: shown,
    asks: asks.filter((a) => a.id === s.id),
    onSession: (id: string) => actions.go({ page: "session", id }),
    ...flowProps(s),
    targets: startable(s),
    onConnect: () => start(s),
    onOpen: () => setOpen(s.id),
    onReconnect: (t: ConnectTarget) => actions.mcpReconnect(host, t.account.engine, t.account.account, t.server),
  });

  const refresh = (
    <button
      type="button"
      className="btn-icon cx-refresh"
      aria-label={loading ? "Checking…" : "Check again"}
      title={loading ? "Checking…" : "Check again"}
      disabled={!online || loading || !listable.length}
      onClick={() => {
        setRefreshInventory(state.mcp);
        setRecheck(listable.map(keyOf));
      }}
    >
      <Icon d={REFRESH} size={15} />
    </button>
  );
  const checking =
    online &&
    shown.some((a) => {
      const status = inventory[keyOf(a)];
      return !a.signedOut && !status?.servers && !status?.error;
    });
  const needs = inSection("needs");
  const connected = inSection("connected");
  const available = inSection("available");
  const page = availablePage(available);
  const opened = open ? services.find((s) => s.id === open) : undefined;
  return (
    <div className="hosts connectors">
      <header className="bar connectors-mobile-header">
        <MenuButton />
        <h1>Connectors</h1>
        <span className="spacer" />
        {refresh}
      </header>
      <div className="scroll">
        <div className="hosts-inner connectors-inner">
          <div className="cx-head">
            <div className="cx-head-text">
              <h1>Connectors</h1>
              <p className="muted">Connect a service once for all sessions on an account.</p>
            </div>
            {hosts.length > 1 && (
              <SelectPicker label="Connector host" value={host} onChange={setHost} options={hosts.map((id) => ({ value: id, label: hostName(state, id) }))} />
            )}
            {refresh}
          </div>
          <div className="cx-tools">
            {accounts.length > 1 && (
              <div className="cx-scope" role="group" aria-label="Connectors by account">
                <button type="button" className="cx-chip" aria-pressed={scope === "all"} onClick={() => setScope("all")}>
                  All accounts
                </button>
                {accounts.map((a) => (
                  <button type="button" key={accountKey(a)} className="cx-chip" aria-pressed={scope === accountKey(a)} onClick={() => setScope(accountKey(a))}>
                    <AccountMark account={a} size={13} />
                    {scopeLabel(a, accounts)}
                  </button>
                ))}
              </div>
            )}
            <label className="cx-search">
              <Icon d={SEARCH} size={14} />
              <input
                className="field"
                type="search"
                aria-label="Search connectors"
                placeholder="Search connectors"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>

          {!online && (
            <p className="cx-notice muted" role="status">
              Connect to {hostName(state, host)} to view or change its connectors.
            </p>
          )}
          {checking ? (
            <p className="cx-notice muted" role="status">
              Checking connectors…
            </p>
          ) : (
            <>
              {online &&
                shown
                  .filter((a) => a.signedOut)
                  .map((a) => (
                    <p key={accountKey(a)} className="cx-notice cx-notice-warn" role="status">
                      <span>
                        {accountText(a)} is logged out on {hostName(state, host)}, so its connectors cannot be listed.
                      </span>
                      <button type="button" className="btn btn-small" onClick={() => actions.go({ page: "hosts", host, tab: "engines" })}>
                        Log in
                      </button>
                    </p>
                  ))}
              {online &&
                shown
                  .filter((a) => inventory[keyOf(a)]?.error && !inventory[keyOf(a)]?.servers)
                  .map((a) =>
                    a.engine === "crew" && /listed for Claude and Codex|unknown engine/i.test(inventory[keyOf(a)]!.error!) ? (
                      <p key={accountKey(a)} className="cx-notice muted" role="status">
                        Update Crew on {hostName(state, host)} to connect services for {a.name}.
                      </p>
                    ) : (
                      <p key={accountKey(a)} className="cx-notice bad" role="alert">
                        {accountText(a)}: {shortError(inventory[keyOf(a)]!.error)}
                      </p>
                    ),
                  )}

              {needs.length > 0 && (
                <Section title="Needs you" count={needs.length}>
                  <div className="cx-grid">
                    {needs.map((s) => (
                      <ServiceCard key={s.id} {...cardProps(s)} />
                    ))}
                  </div>
                </Section>
              )}
              {connected.length > 0 && (
                <Section title="Connected" count={connected.length}>
                  <div className="cx-grid">
                    {connected.map((s) => (
                      <ServiceCard key={s.id} {...cardProps(s)} />
                    ))}
                  </div>
                </Section>
              )}
              {online && (available.length > 0 || !query.trim()) && (
                <Section title="Available" note="Each signs in on the service’s own page.">
                  <div className="cx-grid">
                    {page.shown.map((s) => (flows[s.id] ? <ServiceCard key={s.id} {...cardProps(s)} /> : <AvailableCard key={s.id} {...cardProps(s)} />))}
                    {!query.trim() && shown.some((a) => !a.signedOut) && (
                      <div className="cx-avail cx-avail-own">
                        <span className="cx-tile cx-tile-md cx-tile-empty" aria-hidden="true">
                          <Icon d={PLUS} size={16} />
                        </span>
                        <span className="cx-avail-text">
                          <strong>Your own server</strong>
                          <span className="muted small">Any https MCP address</span>
                        </span>
                        <button type="button" className="btn btn-small" aria-haspopup="dialog" onClick={() => setAdding(true)}>
                          Add
                        </button>
                      </div>
                    )}
                    {page.more > 0 && (
                      <p className="cx-more muted small" role="status">
                        {page.more} more {page.more === 1 ? "service is" : "services are"} not shown. Search to find one.
                      </p>
                    )}
                  </div>
                </Section>
              )}
              {query.trim() && !found.length && (
                <div className="cx-empty muted" role="status">
                  No connectors match your search.
                  <button type="button" className="btn-text btn-small" onClick={() => setQuery("")}>
                    Clear search
                  </button>
                </div>
              )}

              {state.slack && (
                <Section title="Messaging" note="Who can talk to your mates on Slack.">
                  <div className="connector-apps">
                    <SlackCard state={state} actions={actions} />
                  </div>
                </Section>
              )}
            </>
          )}
        </div>
      </div>
      {opened && (
        <ServiceSheet
          service={opened}
          accounts={shown.filter((a) => a.signedOut || state.mcp[keyOf(a)]?.servers)}
          state={state}
          actions={actions}
          host={host}
          {...flowProps(opened)}
          onConnect={(a) => start(opened, a)}
          onDone={() => setOpen(null)}
          onRecheck={() => setRecheck(serviceAccounts(opened).map(keyOf))}
        />
      )}
      {adding && (
        <OwnServer
          accounts={shown.filter((a) => !a.signedOut)}
          taken={services}
          onClose={() => setAdding(false)}
          onAdd={(name, url, account) => {
            const known = knownFor({ name, source: "user" });
            const service: Service = {
              id: known?.id ?? serviceId(name),
              name: known?.name ?? name,
              about: known?.about ?? "",
              brand: known?.brand,
              known,
              entries: [],
            };
            setFlows((f) => ({
              ...f,
              [service.id]: { service, section: "available", targets: [{ kind: "add", account, server: name, url }], phase: "run", at: 0, skipped: [] },
            }));
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function scopeLabel(a: ConnectorAccount, all: ConnectorAccount[]): string {
  if (a.engine === "crew") return a.engineName;
  return all.filter((b) => b.engine === a.engine).length > 1 ? a.name : a.engineName;
}

function Section({ title, count, note, children }: { title: string; count?: number; note?: string; children: ReactNode }) {
  return (
    <section className="cx-section" aria-label={title}>
      <div className="cx-section-head">
        <h2>{title}</h2>
        {count != null && <span className="muted cx-count">{count}</span>}
        {note && <p className="muted small">{note}</p>}
      </div>
      {children}
    </section>
  );
}
