import { useEffect, useMemo, useState } from "react";
import { describeSchedule, scheduleProblem, usageCaps } from "@/entities/automation";
import { DEFAULT_ACCOUNT, effortFor, isAgentHome, loadChoice, metersFor, pickerEngines, readRecent } from "@/entities/engine";
import { type Actions, branchKey, homeOn, hostName, hostOnline, modelsOn, type State, usageOn } from "@/entities/yard";
import { ConnectorPicker } from "@/features/connector-picker";
import { BranchPicker, EffortPicker, FolderPicker, HostPicker, ModelPicker, PermissionPicker } from "@/features/session-setup";
import { type AutomationWindow, hostOf, type Permission, type Schedule } from "@/shared/api";
import { MenuButton, SelectPicker } from "@/shared/ui";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const percent = (text: string): number | null => (text.trim() === "" ? null : Number(text));

export function AutomationForm({ state, actions, host: host0, id }: { state: State; actions: Actions; host: string; id: string }) {
  const existing = id === "new" ? undefined : state.automations[host0]?.find((a) => a.id === id);
  const editing = !!existing;
  const [host, setHost] = useState(host0);
  const target = host === "local" || hostOnline(state, host) ? host : "local";
  const models = modelsOn(state, target);
  const home = homeOn(state, target);
  const workspace = state.workspace[target] || home;

  const [name, setName] = useState(existing?.name ?? "");
  const [prompt, setPrompt] = useState(existing?.prompt ?? "");
  const [cwd, setCwd] = useState(existing?.cwd ?? "");
  const [choice, setChoice] = useState(() =>
    existing ? { engine: existing.engine, model: existing.model, effort: existing.effort } : loadChoice(modelsOn(state, host0)),
  );
  const [permission, setPermission] = useState<Permission>(existing?.permission ?? "ask");
  const [base, setBase] = useState(existing?.base ?? "");
  const [kind, setKind] = useState<Schedule["kind"]>(existing?.schedule.kind ?? "daily");
  const [every, setEvery] = useState(String(existing?.schedule.kind === "interval" ? existing.schedule.every : 1));
  const [unit, setUnit] = useState<"minutes" | "hours">(existing?.schedule.kind === "interval" ? existing.schedule.unit : "hours");
  const [time, setTime] = useState(existing && "time" in existing.schedule ? existing.schedule.time : "09:00");
  const [day, setDay] = useState(existing?.schedule.kind === "weekly" ? existing.schedule.day : 1);
  const [limited, setLimited] = useState(!!existing?.window);
  const [start, setStart] = useState(existing?.window?.start ?? "21:00");
  const [end, setEnd] = useState(existing?.window?.end ?? "09:00");
  const [days, setDays] = useState<number[]>(existing?.window?.days ?? []);
  const [skip, setSkip] = useState(existing?.skipWhileRunning ?? true);
  const [fiveHour, setFiveHour] = useState(existing?.maxFiveHour == null ? "" : String(existing.maxFiveHour));
  const [week, setWeek] = useState(existing?.maxWeek == null ? "" : String(existing.maxWeek));
  const [mcp, setMcp] = useState<string[] | null>(existing ? (existing.mcp ?? null) : []);
  const [mcpTouched, setMcpTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (editing) return;
    if (Object.values(models).some((l) => (l?.length ?? 0) > 0) && !models[choice.engine]?.some((m) => m.id === choice.model)) setChoice(loadChoice(models));
  }, [models, target]);
  useEffect(() => {
    if (!cwd && workspace && !editing) setCwd(workspace);
  }, [workspace]);
  const branchList = state.branches[branchKey(target, cwd)];
  useEffect(() => {
    if (cwd && state.connected) actions.loadBranches(cwd, target);
  }, [cwd, target, state.connected]);
  const isRepo = !!branchList?.current;

  const recent = useMemo(() => {
    const fromSessions = Object.values(state.sessions)
      .filter((s) => hostOf(s) === target && !s.agent && !isAgentHome(s.cwd))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => s.repo || s.cwd);
    return [...new Set([...readRecent(target), ...fromSessions])].slice(0, 12);
  }, [state.sessions, target]);

  const caps = usageCaps(choice.engine, metersFor(choice.engine, usageOn(state, target)).length > 0);
  const schedule: Schedule =
    kind === "interval" ? { kind, every: Number(every), unit } : kind === "daily" ? { kind, time } : kind === "weekly" ? { kind, day, time } : { kind };
  const window: AutomationWindow | null = kind === "interval" && limited ? { start, end, ...(days.length ? { days } : {}) } : null;
  const problem =
    (!name.trim() && "Give it a name.") ||
    (!prompt.trim() && "Write the prompt it runs.") ||
    (!cwd && "Choose a folder.") ||
    scheduleProblem(schedule, window) ||
    ([caps.fiveHour && fiveHour, caps.week && week].some((t) => t && t.trim() !== "" && !(Number(t) >= 0 && Number(t) <= 100))
      ? "A usage limit is a percentage from 0 to 100."
      : null);

  const save = async () => {
    setSaving(true);
    setError(null);
    const r = await actions.saveAutomation(target, {
      ...(existing ? { id: existing.id } : {}),
      name,
      prompt,
      cwd,
      ...choice,
      effort: effortFor(
        models[choice.engine]?.find((m) => m.id === choice.model),
        choice.effort,
      ),
      permission,
      base,
      schedule,
      window,
      skipWhileRunning: skip,
      maxFiveHour: caps.fiveHour ? percent(fiveHour) : null,
      maxWeek: caps.week ? percent(week) : null,
      ...(!existing || mcpTouched ? { mcp: mcp ?? [] } : {}),
    });
    setSaving(false);
    if (r.error) setError(r.error);
    else actions.go({ page: "automations" });
  };

  return (
    <div className="hosts automations">
      <header className="bar">
        <MenuButton />
        <h1>{editing ? "Edit automation" : "New automation"}</h1>
      </header>
      <div className="scroll">
        <div className="hosts-inner automation-form">
          <div className="automation-field">
            <label htmlFor="automation-name">Name</label>
            <input
              id="automation-name"
              className="field"
              aria-label="Automation name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Patrol"
            />
          </div>
          <div className="automation-field">
            <label htmlFor="automation-prompt">Prompt</label>
            <textarea
              id="automation-prompt"
              className="field automation-prompt"
              aria-label="Prompt"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="What each run should do"
            />
          </div>
          <div className="automation-field">
            <span className="automation-label">Workspace</span>
            <div className="new-chips">
              {editing ? (
                <span className="muted small">Runs on {hostName(state, host0)}</span>
              ) : (
                <HostPicker
                  state={state}
                  value={target}
                  onChange={(h) => {
                    setHost(h);
                    setCwd("");
                    setBase("");
                  }}
                  onAddHost={() => actions.go({ page: "hosts" })}
                />
              )}
              <FolderPicker
                host={target}
                home={home}
                workspace={workspace}
                value={cwd}
                recent={recent}
                dirs={state.dirs}
                listDirs={actions.listDirs}
                onChange={(f) => {
                  setCwd(f);
                  setBase("");
                }}
              />
              {isRepo && <BranchPicker current={branchList.current!} branches={branchList.branches ?? []} value={base} onChange={setBase} />}
            </div>
            <div className="automation-pickers">
              <ModelPicker models={models} value={choice} engines={pickerEngines(models)} onChange={setChoice} />
              <EffortPicker models={models} value={choice} onChange={(effort) => setChoice({ ...choice, effort })} />
              <PermissionPicker engine={choice.engine} value={permission} onChange={setPermission} />
            </div>
            <span className="muted small">
              {isRepo
                ? `Each run gets a new worktree cut from ${base || "the default branch"}, fetched first.`
                : "Not a git repository: runs work in the folder itself, one at a time."}
            </span>
          </div>
          <div className="automation-field">
            <span className="automation-label">Connectors</span>
            <ConnectorPicker
              state={state}
              actions={actions}
              host={target}
              engine={choice.engine}
              account={DEFAULT_ACCOUNT}
              value={mcp}
              who="Each run"
              onChange={(list) => {
                setMcp(list);
                setMcpTouched(true);
              }}
            />
          </div>
          <div className="automation-field">
            <span className="automation-label">Schedule</span>
            <div className="row automation-schedule">
              <SelectPicker<Schedule["kind"]>
                label="Schedule type"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "interval", label: "Every few minutes or hours" },
                  { value: "daily", label: "Daily" },
                  { value: "weekly", label: "Weekly" },
                  { value: "manual", label: "Manual: only when started" },
                ]}
              />
              {kind === "interval" && (
                <>
                  <input aria-label="Repeat every" className="field" type="number" min={1} value={every} onChange={(e) => setEvery(e.target.value)} />
                  <SelectPicker<"minutes" | "hours">
                    label="Repeat unit"
                    value={unit}
                    onChange={setUnit}
                    options={[
                      { value: "minutes", label: "minutes" },
                      { value: "hours", label: "hours" },
                    ]}
                  />
                </>
              )}
              {kind === "weekly" && (
                <SelectPicker label="Day of the week" value={day} onChange={setDay} options={DAYS.map((label, value) => ({ value, label }))} />
              )}
              {(kind === "daily" || kind === "weekly") && (
                <input
                  aria-label="Time"
                  className="field"
                  type="text"
                  placeholder="HH:MM"
                  maxLength={5}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              )}
            </div>
            {kind === "interval" && (
              <>
                <div className="row automation-schedule">
                  <label className="check">
                    <input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} />
                    Only between
                  </label>
                  {limited && (
                    <div className="row">
                      <input
                        aria-label="Window start"
                        className="field"
                        type="text"
                        placeholder="HH:MM"
                        maxLength={5}
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                      />
                      <span className="muted">and</span>
                      <input
                        aria-label="Window end"
                        className="field"
                        type="text"
                        placeholder="HH:MM"
                        maxLength={5}
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    </div>
                  )}
                </div>
                {limited && (
                  <>
                    <div className="row automation-days" role="group" aria-label="Window start days">
                      {DAYS.map((d, i) => (
                        <button
                          type="button"
                          key={d}
                          className="btn-text"
                          aria-label={`Window starts on ${d}`}
                          aria-pressed={days.includes(i)}
                          onClick={() => setDays(days.includes(i) ? days.filter((day) => day !== i) : [...days, i].sort())}
                        >
                          {d.slice(0, 3)}
                        </button>
                      ))}
                    </div>
                    <span className="muted small">
                      {days.length ? "Selected days" : "Every day"}; days name when the window starts, including overnight runs.
                    </span>
                  </>
                )}
              </>
            )}
            <span className="muted small">
              {kind === "manual"
                ? "Runs only when started, with Run now or by a script."
                : `${describeSchedule(schedule, window)}, in ${hostName(state, target)}'s local time zone. A run missed while Crew was off starts once when it is back${window ? ", only inside the window" : ""}.`}
            </span>
          </div>
          <div className="automation-field">
            <span className="automation-label">Skip a run</span>
            <label className="check">
              <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
              While the previous run is still going
            </label>
            <div className="row automation-limits">
              <label>
                When 5-hour usage is above
                <input
                  aria-label="5-hour usage limit percent"
                  className="field"
                  type="number"
                  min={0}
                  max={100}
                  placeholder={caps.fiveHour ? "no limit" : "n/a"}
                  disabled={!caps.fiveHour}
                  value={caps.fiveHour ? fiveHour : ""}
                  onChange={(e) => setFiveHour(e.target.value)}
                />
                %
              </label>
              <label>
                {caps.weekLabel}
                <input
                  aria-label={choice.engine === "grok" ? "Credit usage limit percent" : "Weekly usage limit percent"}
                  className="field"
                  type="number"
                  min={0}
                  max={100}
                  placeholder={caps.week ? "no limit" : "n/a"}
                  disabled={!caps.week}
                  value={caps.week ? week : ""}
                  onChange={(e) => setWeek(e.target.value)}
                />
                %
              </label>
            </div>
            <span className="muted small">{caps.note}</span>
          </div>
          {(error || problem) && (
            <div className="small automation-reason" role="alert">
              {error ?? problem}
            </div>
          )}
          <div className="form-actions">
            {editing && confirmDelete ? (
              <>
                <span className="muted small">Its runs stay as sessions.</span>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    actions.deleteAutomation(host0, existing!.id);
                    actions.go({ page: "automations" });
                  }}
                >
                  Confirm delete
                </button>
                <button type="button" className="btn-text" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <>
                {editing && (
                  <button type="button" className="btn-text danger" aria-label="Delete automation" onClick={() => setConfirmDelete(true)}>
                    Delete<span className="action-detail"> automation</span>
                  </button>
                )}
                <span className="spacer" />
                <button type="button" className="btn-text" onClick={() => actions.go({ page: "automations" })}>
                  Cancel
                </button>
                <button type="button" className="btn-primary" disabled={!!problem || saving || !state.connected} onClick={() => void save()}>
                  {saving ? "Saving" : "Save automation"}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
