import { useState } from "react";
import {
  loadDefaults,
  saveDefaults,
  type DefaultTarget,
} from "./launchDefaults";
import {
  loadChoice,
  loadHost,
  validChoice,
  type Choice,
} from "./sessionDefaults";
import { pickerEngines } from "./engines";
// Settings: what this browser keeps for itself (notifications, which hosts
// the sidebar lists), and Voice, whose language and model each host keeps.
import { useNotifySetting } from "./notify";
import { setHostShown, useHiddenHosts } from "./sidebarHosts";
import { VoiceSettings } from "./VoiceSettings";
import { hostName, modelsOn, type Actions, type State } from "./store";
import {
  Cloud,
  MenuButton,
  HostPicker,
  ModelPicker,
  EffortPicker,
} from "./App";

function Switch({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange(): void;
}) {
  return (
    <button
      className="switch"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
    >
      <span className="switch-knob" />
    </button>
  );
}

function DefaultPreferences({
  target,
  state,
  actions,
}: {
  target: DefaultTarget;
  state: State;
  actions: Actions;
}) {
  const [saved, setSaved] = useState(() => loadDefaults(target));
  const [host, setHost] = useState(() => saved?.host ?? loadHost());
  const knownHost =
    host === "local" ||
    !state.connected ||
    state.hosts.some((h) => h.id === host);
  const selectedHost = knownHost ? host : "local";
  const models = modelsOn(state, selectedHost);
  const [chosen, setChosen] = useState<Choice>(
    () => saved?.choice ?? loadChoice(models, selectedHost),
  );
  const choice = validChoice(models, chosen);
  const available = !!models[choice.engine]?.some((m) => m.id === choice.model);
  const [notice, setNotice] = useState("");
  const changeHost = (next: string) => {
    setHost(next);
    setNotice("");
    setChosen(loadChoice(modelsOn(state, next), next));
  };
  const save = () => {
    const next = { host: selectedHost, choice };
    if (!saveDefaults(target, next)) {
      setNotice("Could not save defaults in this browser.");
      return;
    }
    setSaved(next);
    setNotice("Defaults saved.");
  };
  const reset = () => {
    if (!saveDefaults(target, null)) {
      setNotice("Could not reset defaults in this browser.");
      return;
    }
    setSaved(null);
    const nextHost = loadHost();
    setHost(nextHost);
    setChosen(loadChoice(modelsOn(state, nextHost), nextHost));
    setNotice("Defaults reset. Last-used selections will be used.");
  };
  return (
    <section
      className="host-card composer-large"
      aria-labelledby={`defaults-${target}`}
    >
      <div className="settings-text">
        <h2 id={`defaults-${target}`}>New session defaults</h2>
        <span className="muted small">
          Choose a host, model and effort for new sessions in this browser.
        </span>
      </div>
      <div
        className="row preference-pickers"
        role="group"
        aria-label="New session defaults"
      >
        <HostPicker
          state={state}
          value={selectedHost}
          onChange={changeHost}
          onAddHost={() => actions.go({ page: "hosts" })}
          allowOffline
        />
        {available && (
          <ModelPicker
            models={models}
            value={choice}
            engines={pickerEngines(models)}
            onChange={(c) => {
              setChosen(c);
              setNotice("");
            }}
          />
        )}
        {available && (
          <EffortPicker
            models={models}
            value={choice}
            onChange={(effort) => {
              setChosen({ ...choice, effort });
              setNotice("");
            }}
          />
        )}
        {!available && (
          <span className="muted small">
            Connect this host to choose a model.
          </span>
        )}
      </div>
      <div className="row">
        <button className="btn-primary" disabled={!available} onClick={save}>
          Save defaults
        </button>
        {saved && (
          <button className="btn-text" onClick={reset}>
            Use last used
          </button>
        )}
        {notice && (
          <span className="muted small" role="status">
            {notice}
          </span>
        )}
      </div>
    </section>
  );
}

export function SettingsPage({
  state,
  actions,
}: {
  state: State;
  actions: Actions;
}) {
  const notify = useNotifySetting();
  const hidden = useHiddenHosts();
  const hosts = ["local", ...state.hosts.map((h) => h.id)];
  return (
    <div className="hosts settings">
      <header className="bar">
        <MenuButton />
        <h1>Settings</h1>
      </header>
      <div className="scroll">
        <div className="hosts-inner">
          <section className="host-card" aria-labelledby="settings-manage">
            <div className="settings-text">
              <h2 id="settings-manage">Hosts, subscriptions & connectors</h2>
              <span className="muted small">
                Machines that run sessions, the accounts they sign in with, and the tools sessions can reach.
              </span>
            </div>
            <div className="settings-list">
              {(
                [
                  ["hosts", "Hosts", `${hosts.length} ${hosts.length === 1 ? "machine" : "machines"} · add, remove and sign engines in`],
                  ["subscriptions", "Subscriptions", "Accounts and usage across hosts · add or remove accounts"],
                  ["connectors", "Connectors", "MCP servers and connections"],
                ] as const
              ).map(([page, title, detail]) => (
                <div key={page} className="settings-row settings-host">
                  <span className="settings-text">
                    <strong>{title}</strong>
                    <span className="muted small">{detail}</span>
                  </span>
                  <button className="btn" aria-label={`Open ${title}`} onClick={() => actions.go({ page })}>
                    Open
                  </button>
                </div>
              ))}
            </div>
          </section>
          <DefaultPreferences
            target="sessions"
            state={state}
            actions={actions}
          />
          <section
            className="host-card"
            aria-labelledby="settings-notifications"
          >
            <div className="settings-row">
              <span className="settings-text">
                <h2 id="settings-notifications">Notifications</h2>
                <span className="muted small">
                  When you’re away, get alerts for approvals, failures and turns that took at least a minute.
                </span>
              </span>
              <Switch
                label="Notifications"
                on={notify.on}
                onChange={() => void notify.toggle()}
              />
            </div>
            {notify.hint && (
              <div className="notify-hint" role="status">
                {notify.hint}
              </div>
            )}
          </section>
          <section className="host-card" aria-labelledby="settings-bottom-bar">
            <div className="settings-text">
              <h2 id="settings-bottom-bar">Bottom bar</h2>
              <span className="muted small">
                Choose which hosts contribute status, CPU, memory and plan usage.
              </span>
            </div>
            <div className="settings-list">
              {hosts.map((id) => {
                const name = hostName(state, id);
                return (
                  <div key={id} className="settings-row settings-host">
                    <span className="settings-host-name">
                      <span className="host-name">{name}</span>
                      {id !== "local" && <Cloud size={12} />}
                    </span>
                    <Switch
                      label={`Show ${name} in bottom bar`}
                      on={!hidden.includes(id)}
                      onChange={() => setHostShown(id, hidden.includes(id))}
                    />
                  </div>
                );
              })}
            </div>
            <div className="row">
              <button
                className="btn"
                onClick={() => actions.go({ page: "hosts" })}
              >
                Manage hosts
              </button>
            </div>
          </section>
          <VoiceSettings state={state} actions={actions} />
        </div>
      </div>
    </div>
  );
}
