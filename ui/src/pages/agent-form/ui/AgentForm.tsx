import { useEffect, useMemo, useRef, useState } from "react";
import {
  AGENT_COLORS,
  AGENT_FACES,
  AGENT_NAME_MAX,
  AgentAvatar,
  agentHost,
  cleanName,
  faceOf,
  handleFor,
  matePaint,
  moveNote,
  nameProblem,
  onHost,
} from "@/entities/agent";
import { accountChoices, choiceOnEngine, DEFAULT_ACCOUNT, effortFor, isAgentHome, loadChoice, pickerEngines, readRecent } from "@/entities/engine";
import { type Actions, accountsOn, homeOn, hostName, hostOnline, modelsOn, type State } from "@/entities/yard";
import { ConnectorPicker } from "@/features/connector-picker";
import { CustomColour } from "@/features/edit-agent";
import { AccountPicker, EffortPicker, FolderPicker, HostPicker, ModelPicker, PermissionPicker } from "@/features/session-setup";
import { type AgentColor, type AgentFace, type Engine, hostOf, type Permission } from "@/shared/api";
import { tilde } from "@/shared/lib";
import { MenuButton } from "@/shared/ui";

export function AgentForm({ state, actions, id }: { state: State; actions: Actions; id: string }) {
  const existing = state.agents.find((a) => a.id === id);
  const [host, setHost] = useState(() => (existing ? agentHost(existing) : "local"));
  const models = modelsOn(state, host);
  const home = homeOn(state, host);
  const workspace = state.workspace[host] || home;
  const online = hostOnline(state, host);
  const [name, setName] = useState(existing?.name ?? "");
  const [color, setColor] = useState<AgentColor>(existing?.color ?? AGENT_COLORS[state.agents.length % AGENT_COLORS.length]);
  const [face, setFace] = useState<AgentFace>(() => (existing ? faceOf(existing) : AGENT_FACES[(state.agents.length * 3 + 1) % AGENT_FACES.length]));
  const [about, setAbout] = useState(existing?.about ?? "");
  const [instructions, setInstructions] = useState(existing?.instructions ?? "");
  const [memory, setMemory] = useState(existing?.memory ?? "");
  const liveMemory = existing?.memory ?? "";
  const memoryBase = useRef(liveMemory);
  useEffect(() => {
    if (memory === memoryBase.current) setMemory(liveMemory);
    memoryBase.current = liveMemory;
  }, [liveMemory]);
  const [cwd, setCwd] = useState(existing?.cwd ?? "");
  const [permission, setPermission] = useState<Permission>(existing?.permission ?? "ask");
  const [choice, setChoice] = useState(() =>
    existing?.model ? { engine: existing.engine, model: existing.model, effort: existing.effort } : loadChoice(models),
  );
  const [picked, setPicked] = useState(existing?.account ?? DEFAULT_ACCOUNT);
  const accounts = accountsOn(state, host);
  const account = accountChoices(accounts, choice.engine).some((a) => a.id === picked) ? picked : DEFAULT_ACCOUNT;
  const [mcp, setMcp] = useState<string[] | null>(existing ? (existing.mcp ?? null) : []);
  const [mcpTouched, setMcpTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    const listed = models[choice.engine] ?? [];
    if (listed.some((m) => m.id === choice.model)) return;
    if (existing?.model && !listed.length && host === agentHost(existing)) return;
    const engine = choice.engine;
    const list = models[engine] ?? [];
    const first = list.find((m) => m.isDefault) ?? list[0];
    setChoice(first ? { engine, model: first.id, effort: first.defaultEffort ?? first.efforts[0] ?? "" } : loadChoice(models));
  }, [models]);
  const engines = pickerEngines(models, choice.engine);
  const recent = useMemo(() => {
    const fromSessions = Object.values(state.sessions)
      .filter((s) => hostOf(s) === host && !s.agent && !isAgentHome(s.cwd))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => s.repo || s.cwd);
    return [...new Set([...readRecent(host), ...fromSessions])].slice(0, 12);
  }, [state.sessions, host]);
  const pickHost = (next: string) => {
    if (next === host) return;
    setHost(next);
    setCwd("");
  };
  const pickAccount = (engine: Engine, accountId: string) => {
    setPicked(accountId);
    const next = engine === choice.engine ? null : choiceOnEngine(models, engine, choice.effort);
    if (next) setChoice(next);
  };
  const neighbours = onHost(state.agents, host);
  const nameIssue = name ? nameProblem(name, neighbours, existing?.id) : null;
  const problem = nameProblem(name, neighbours, existing?.id) ?? (!choice.model ? "Pick a model." : null);
  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await actions.saveAgent({
      ...(existing ? { id: existing.id } : {}),
      name: cleanName(name),
      color,
      face,
      about,
      instructions,
      ...(!existing || memory !== memoryBase.current ? { memory } : {}),
      engine: choice.engine,
      model: choice.model,
      effort: effortFor(
        models[choice.engine]?.find((m) => m.id === choice.model),
        choice.effort,
      ),
      account,
      cwd,
      permission,
      host,
      ...(!existing || mcpTouched ? { mcp: mcp ?? [] } : {}),
    });
    setSaving(false);
    if (r.error) setError(r.error);
    else actions.go(existing ? { page: "agent", id: existing.id } : { page: "agents" });
  };
  const remove = async () => {
    setError(null);
    const r = await actions.deleteAgent(existing!.id);
    if (r.error) {
      setError(r.error);
      setConfirmDelete(false);
    } else actions.go({ page: "agents" });
  };
  const deleteControls = existing && (
    <div className="row agent-form-delete">
      {confirmDelete ? (
        <>
          <span className="muted small">Its conversation{state.slack?.agentApps?.[existing.id] ? " and its Slack app go" : " goes"} too.</span>
          <button type="button" className="btn danger" onClick={() => void remove()}>
            Confirm delete
          </button>
          <button type="button" className="btn-text" onClick={() => setConfirmDelete(false)}>
            Keep it
          </button>
        </>
      ) : (
        <button type="button" className="btn-text danger" onClick={() => setConfirmDelete(true)}>
          Delete mate
        </button>
      )}
    </div>
  );
  const named = (h: string) => hostName(state, h);
  const elsewhere = host !== "local" ? ` on ${named(host)}` : "";
  const moving = moveNote(existing, host, named);
  return (
    <div className="hosts automations agents">
      <header className="bar">
        <MenuButton />
        <h1>{existing ? `Edit ${existing.name}` : "New mate"}</h1>
      </header>
      <div className="scroll">
        <div className="hosts-inner automation-form agent-form">
          <div className="agent-form-hero">
            <AgentAvatar agent={{ id: existing?.id, color, face }} size="xl" />
            <div className="agent-form-name">
              <label htmlFor="agent-name" className="sr-only">
                Name
              </label>
              <input
                id="agent-name"
                className="field agent-name-input"
                value={name}
                maxLength={AGENT_NAME_MAX + 8}
                onChange={(e) => setName(e.target.value)}
                placeholder="Mate name"
                autoFocus={!existing}
              />
              {nameIssue ? (
                <span className="small automation-reason" role="alert">
                  {nameIssue}
                </span>
              ) : (
                <span className="muted small">
                  {name.trim() ? `Mention it as @${handleFor(name, neighbours, existing?.id)}` : "Enter a name to create an @handle."}
                </span>
              )}
            </div>
          </div>
          <section className="agent-form-card" aria-labelledby="agent-form-look">
            <div className="agent-form-card-head">
              <h2 id="agent-form-look">Appearance</h2>
            </div>
            <div className="automation-field">
              <span className="automation-label">Face</span>
              <div className="agent-faces" role="group" aria-label="Face">
                {AGENT_FACES.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className="btn-icon agent-face-option"
                    aria-label={`Face: ${f}`}
                    aria-pressed={face === f}
                    title={f}
                    onClick={() => setFace(f)}
                  >
                    <AgentAvatar agent={{ id: `${existing?.id ?? "new"}-${f}`, color, face: f }} size="lg" still={face !== f} />
                  </button>
                ))}
              </div>
            </div>
            <div className="automation-field">
              <span className="automation-label">Colour</span>
              <div className="agent-colors" role="group" aria-label="Colour">
                {AGENT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="btn-icon agent-swatch"
                    aria-label={`Colour: ${c}`}
                    aria-pressed={color === c}
                    title={c}
                    onClick={() => setColor(c)}
                  >
                    <span className="agent-swatch-dot" style={{ backgroundColor: matePaint(c).accent }} />
                  </button>
                ))}
              </div>
              <div className="agent-custom-colour">
                <CustomColour value={matePaint(color).accent} onChange={setColor} />
              </div>
            </div>
          </section>
          <section className="agent-form-card" aria-labelledby="agent-form-role">
            <div className="agent-form-card-head">
              <h2 id="agent-form-role">Role</h2>
              <p className="muted small">Changes take effect on the next message.</p>
            </div>
            <div className="automation-field">
              <label htmlFor="agent-about">What it is for</label>
              <input
                id="agent-about"
                className="field"
                value={about}
                maxLength={160}
                onChange={(e) => setAbout(e.target.value)}
                placeholder="Reviews my pull requests"
              />
            </div>
            <div className="automation-field">
              <label htmlFor="agent-instructions">Instructions</label>
              <textarea
                id="agent-instructions"
                className="field automation-prompt"
                rows={5}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="Who it is and how it works: tone, what to check, what never to do"
              />
              <span className="muted small">Given at the start of its conversation.</span>
            </div>
            <div className="automation-field">
              <label htmlFor="agent-memory">Memory</label>
              <textarea
                id="agent-memory"
                className="field automation-prompt"
                rows={4}
                value={memory}
                onChange={(e) => setMemory(e.target.value)}
                placeholder="Facts to keep in mind: names, conventions, where things live"
              />
              <span className="muted small">Facts it keeps in mind.</span>
            </div>
          </section>
          <section className="agent-form-card" aria-labelledby="agent-form-where">
            <div className="agent-form-card-head">
              <h2 id="agent-form-where">Workspace</h2>
              <p className="muted small">
                {cwd ? `It works in ${tilde(cwd, home)}${elsewhere}, one writer at a time.` : `It works in a folder of its own on ${named(host)}.`}
                {permission === "full" && " Full access: it runs anything without asking."}
                {moving && ` ${moving}`}
                {!online && host !== "local" && ` ${named(host)} is offline: changes can be saved once it is back.`}
              </p>
            </div>
            <div className="agent-form-where">
              <div className="new-chips">
                <HostPicker state={state} value={host} onChange={pickHost} onAddHost={() => actions.go({ page: "hosts" })} />
                <FolderPicker
                  host={host}
                  home={home}
                  workspace={workspace}
                  value={cwd}
                  recent={recent}
                  dirs={state.dirs}
                  listDirs={actions.listDirs}
                  onChange={setCwd}
                  placeholder="Its own folder"
                />
                {cwd && (
                  <button type="button" className="btn-text" onClick={() => setCwd("")}>
                    Use its own folder
                  </button>
                )}
              </div>
              <div className="automation-pickers">
                <ModelPicker models={models} value={choice} engines={engines} onChange={setChoice} accounts={{ [choice.engine]: account }} />
                {accountChoices(accounts, choice.engine).length > 1 && (
                  <AccountPicker
                    state={state}
                    host={host}
                    engine={choice.engine}
                    account={account}
                    engines={engines}
                    onPick={pickAccount}
                    onManage={() => actions.go({ page: "hosts", host, tab: "engines" })}
                  />
                )}
                <EffortPicker models={models} value={choice} onChange={(effort) => setChoice({ ...choice, effort })} />
                <PermissionPicker engine={choice.engine} value={permission} onChange={setPermission} />
              </div>
            </div>
          </section>
          <section className="agent-form-card" aria-labelledby="agent-form-connectors">
            <div className="agent-form-card-head">
              <h2 id="agent-form-connectors">Connectors</h2>
              <p className="muted small">Only you can change which servers this mate can use.</p>
            </div>
            <ConnectorPicker
              state={state}
              actions={actions}
              host={host}
              engine={choice.engine}
              account={account}
              value={mcp}
              who="It"
              onChange={(list) => {
                setMcp(list);
                setMcpTouched(true);
              }}
            />
          </section>
          {(error || (name && problem && !nameIssue)) && (
            <div className="small automation-reason" role="alert">
              {error ?? problem}
            </div>
          )}
          <div className="form-actions agent-form-foot">
            {deleteControls}
            <span className="spacer" />
            <button type="button" className="btn-text" onClick={() => actions.go(existing ? { page: "agent", id: existing.id } : { page: "agents" })}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={!!problem || saving || !state.connected || !online} onClick={() => void save()}>
              {saving ? "Saving" : existing ? "Save mate" : "Create mate"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
