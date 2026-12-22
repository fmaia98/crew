import { useState } from "react";
import type { NotifySettings } from "./protocol";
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
// the sidebar lists). Nothing here goes to yardd.
import { useNotifySetting } from "./notify";
import { setHostShown, useHiddenHosts } from "./sidebarHosts";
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
          Start new sessions on this host with this model. Existing sessions
          keep their settings. Agents keep their own, set on the Agents page.
        </span>
      </div>
      <div
        className="row"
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

const IDLE_OPTIONS: { label: string; secs: number }[] = [
  { label: "2 min", secs: 120 },
  { label: "5 min", secs: 300 },
  { label: "10 min", secs: 600 },
  { label: "15 min", secs: 900 },
];

const CATEGORIES: { key: keyof NotifySettings; label: string; detail: string }[] = [
  { key: "approvals", label: "Approvals", detail: "Command & edit approvals with Allow / Deny actions" },
  { key: "questions", label: "Questions", detail: "Agent questions waiting on your answer" },
  { key: "agentNeedsYou", label: "Agent needs you", detail: "When an agent explicitly calls notify_owner" },
  { key: "finished", label: "Long turns", detail: "Completed turns of a minute or more (non-automation)" },
  { key: "failed", label: "Failures", detail: "Session and automation errors with Retry" },
  { key: "slackAccess", label: "Slack approvals", detail: "Guest requests in Slack with Approve / Deny" },
  { key: "connectors", label: "Connector requests", detail: "When an agent asks to connect a service" },
  { key: "overload", label: "Host overload", detail: "CPU or memory pressure episodes" },
];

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
  const [testNote, setTestNote] = useState("");
  const serverNotify =
    state.notify ?? Object.values(state.hostNotify)[0] ?? null;
  const settings: NotifySettings = serverNotify?.settings ?? {
    desktopIdleSecs: 300,
    minTurnSecs: 60,
    approvals: true,
    questions: true,
    agentNeedsYou: true,
    finished: true,
    failed: true,
    slackAccess: true,
    connectors: true,
    overload: true,
  };

  // Collect APNs push readiness across local and connected remote hosts.
  const apnsHosts = [
    ...(state.notify ? [{ id: "local", name: hostName(state, "local"), apns: state.notify.apns }] : []),
    ...state.hosts
      .filter((h) => state.hostNotify[h.id])
      .map((h) => ({ id: h.id, name: h.name, apns: state.hostNotify[h.id].apns })),
  ];
  const configuredApns = apnsHosts.filter((h) => h.apns.configured);
  const pushDevices = configuredApns.flatMap((h) => h.apns.devices.map((d) => ({ ...d, host: h.name })));

  const updateSetting = (patch: Partial<NotifySettings>) => {
    const targets = ["local", ...state.hosts.filter((h) => h.status === "connected").map((h) => h.id)];
    for (const h of targets) {
      void actions.setNotifySettings(h, patch);
    }
  };

  const sendTest = async () => {
    setTestNote("Sending…");
    // Prefer a host with APNs configured if local doesn't have it, else local.
    const target = configuredApns[0]?.id ?? "local";
    const res = await actions.testNotify(target);
    if (res.error) {
      setTestNote(res.error);
      return;
    }
    const where = [res.windows ? "desktop" : null, res.mobile ? "iPhone" : null].filter(Boolean);
    setTestNote(where.length ? `Sent to ${where.join(" and ")}.` : "Sent (enable notifications on a device to see it).");
  };

  return (
    <div className="hosts settings">
      <header className="bar">
        <MenuButton />
        <h1>Settings</h1>
      </header>
      <div className="scroll">
        <div className="hosts-inner">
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
                  Actionable banners routed to the device you’re using — Mac while active, iPhone when working on mobile or after desktop goes idle.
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
            <div className="settings-divider" />
            <div className="settings-row settings-wrap">
              <span className="settings-text">
                <span className="settings-label">Switch to iPhone after desktop is idle</span>
                <span className="muted small">
                  Sessions you’re working on from iPhone always notify on iPhone. Pending approvals hand off automatically once desktop goes idle.
                </span>
              </span>
              <div className="segmented" role="group" aria-label="Desktop idle delay">
                {IDLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.secs}
                    type="button"
                    className="btn-quiet"
                    aria-pressed={settings.desktopIdleSecs === opt.secs}
                    onClick={() => updateSetting({ desktopIdleSecs: opt.secs })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="settings-divider" />
            <div className="settings-list">
              {CATEGORIES.map((c) => (
                <div key={c.key} className="settings-row">
                  <span className="settings-text">
                    <span className="settings-label">{c.label}</span>
                    <span className="muted small">{c.detail}</span>
                  </span>
                  <Switch
                    label={c.label}
                    on={Boolean(settings[c.key])}
                    onChange={() => updateSetting({ [c.key]: !settings[c.key] })}
                  />
                </div>
              ))}
            </div>
            <div className="settings-divider" />
            <div className="settings-row settings-wrap">
              <span className="settings-text">
                <span className="settings-label">iPhone push (APNs · E2E encrypted)</span>
                <span className="muted small">
                  {configuredApns.length > 0
                    ? pushDevices.length > 0
                      ? `Ready (${configuredApns[0].apns.mode === "relay" ? "Relay · E2E" : configuredApns[0].apns.e2e ? "Direct · E2E" : "Direct"}) · ${pushDevices.map((d) => d.deviceName).join(", ")}`
                      : `Configured on ${configuredApns.map((h) => h.name).join(", ")} · open the iOS app to register your iPhone.`
                    : "Not configured on this host. Set YARD_APNS_RELAY_URL (E2E relay) or place apns.p8 and apns.json in ~/.yard on the host your iPhone connects to."}
                </span>
              </span>
              <div className="row">
                <button type="button" className="btn" onClick={() => void sendTest()}>
                  Send test
                </button>
                {testNote && (
                  <span className="muted small" role="status">
                    {testNote}
                  </span>
                )}
              </div>
            </div>
          </section>
          <section className="host-card" aria-labelledby="settings-bottom-bar">
            <div className="settings-text">
              <h2 id="settings-bottom-bar">Bottom bar</h2>
              <span className="muted small">
                Show host status, CPU and memory in the bottom bar. Plan usage comes from these hosts.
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
                    <span className="muted small">Show in bottom bar</span>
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
          <div className="muted small">Kept in this browser.</div>
        </div>
      </div>
    </div>
  );
}
