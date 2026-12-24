import { type RefObject, useEffect, useState } from "react";
import { accountChoices, accountOf, DEFAULT_ACCOUNT, ENGINE_NAME, ENGINES } from "@/entities/engine";
import { type Actions, accountsOn, branchKey, homeOn, hostName, hostOnline, modelsOn, type State } from "@/entities/yard";
import { BranchPicker, FolderPicker } from "@/features/session-setup";
import { type Engine, hostOf, type SessionMeta } from "@/shared/api";
import { AnchoredPopover, SelectPicker } from "@/shared/ui";

export function SessionHandover({
  anchor,
  session,
  state,
  actions,
  onClose,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  session: SessionMeta;
  state: State;
  actions: Actions;
  onClose(): void;
}) {
  const from = hostOf(session);
  const [host, setHost] = useState(from);
  const acrossHosts = host !== from;
  const sourceOnline = hostOnline(state, from);
  const destinationOnline = hostOnline(state, host);
  const catalog = modelsOn(state, host);
  const [engine, setEngine] = useState<Engine>(session.engine);
  const [account, setAccount] = useState(accountOf(session));
  const [model, setModel] = useState(session.model);
  const [cwd, setCwd] = useState("");
  const [base, setBase] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const models = catalog[engine] ?? [];
  const accounts = accountChoices(accountsOn(state, host), engine);
  const selectedModel = models.find((entry) => entry.id === model);
  const busy = ["running", "needs_approval", "queued"].includes(session.status);
  const changed = acrossHosts || engine !== session.engine || account !== accountOf(session) || model !== session.model;
  const valid = !!selectedModel && accounts.some((entry) => entry.id === account);
  const chooseEngine = (next: Engine) => {
    if (next === engine) return;
    const available = catalog[next] ?? [];
    setEngine(next);
    setAccount(!acrossHosts && next === session.engine ? accountOf(session) : DEFAULT_ACCOUNT);
    setModel(available.some((entry) => entry.id === session.model) ? session.model : ((available.find((entry) => entry.isDefault) ?? available[0])?.id ?? ""));
  };
  const chooseHost = (next: string) => {
    const nextCatalog = modelsOn(state, next);
    const nextEngine = nextCatalog[session.engine]?.length ? session.engine : (ENGINES.find((id) => nextCatalog[id]?.length) ?? session.engine);
    const available = nextCatalog[nextEngine] ?? [];
    setHost(next);
    setEngine(nextEngine);
    setAccount(next === from ? accountOf(session) : DEFAULT_ACCOUNT);
    setModel(available.some((entry) => entry.id === session.model) ? session.model : ((available.find((entry) => entry.isDefault) ?? available[0])?.id ?? ""));
    setCwd("");
    setBase(null);
    setError("");
  };
  useEffect(() => {
    if (acrossHosts && cwd && destinationOnline) actions.loadBranches(cwd, host);
  }, [acrossHosts, cwd, host, destinationOnline]);
  const branches = state.branches[branchKey(host, cwd)];
  const sourceBranch = session.branch && branches?.branches?.includes(session.branch) ? session.branch : "";
  const startBase = base ?? sourceBranch;
  const folders = [
    ...new Set(
      Object.values(state.sessions)
        .filter((s) => hostOf(s) === host && !s.agent)
        .map((s) => s.repo || s.cwd),
    ),
  ];
  const destinations = ["local", ...state.hosts.map((h) => h.id)].filter((id) => id === from || hostOnline(state, id));
  const submit = async () => {
    if (!selectedModel || pending) return;
    const effort = selectedModel.efforts.includes(session.effort) ? session.effort : (selectedModel.defaultEffort ?? selectedModel.efforts[0] ?? "");
    if (!acrossHosts) {
      actions.handoff(session.id, engine, model, effort, account);
      onClose();
      return;
    }
    setPending(true);
    setError("");
    const result = await actions.handoffToHost({ sessionId: session.id, host, cwd, engine, model, effort, account, base: startBase || undefined });
    setPending(false);
    if (result.error) setError(result.error);
    else onClose();
  };
  return (
    <AnchoredPopover anchor={anchor} label="Handover session" onClose={onClose}>
      <div className="popover-heading">
        <strong>Handover session</strong>
      </div>
      <p className="muted">
        {acrossHosts
          ? "The new session gets a conversation brief. Files, attachments, and uncommitted edits stay on the source host."
          : "Continue in the same folder. The new session will appear under this one."}
      </p>
      <div className="handover-fields">
        {destinations.length > 1 && (
          <>
            <span className="muted">Host</span>
            <SelectPicker label="Host" value={host} onChange={chooseHost} options={destinations.map((value) => ({ value, label: hostName(state, value) }))} />
          </>
        )}
        <span className="muted">Agent</span>
        <SelectPicker
          label="Engine"
          value={engine}
          onChange={chooseEngine}
          options={ENGINES.filter((id) => catalog[id]?.length).map((value) => ({ value, label: ENGINE_NAME[value] }))}
        />
        <span className="muted">Account</span>
        <SelectPicker label="Account" value={account} onChange={setAccount} options={accounts.map((entry) => ({ value: entry.id, label: entry.name }))} />
        <span className="muted">Model</span>
        <SelectPicker label="Model" value={model} onChange={setModel} options={models.map((entry) => ({ value: entry.id, label: entry.name }))} />
        {acrossHosts && (
          <>
            <span className="muted">Project folder</span>
            <FolderPicker
              host={host}
              home={homeOn(state, host)}
              workspace={state.workspace[host] || homeOn(state, host)}
              value={cwd}
              recent={folders}
              dirs={state.dirs}
              listDirs={actions.listDirs}
              onChange={(path) => {
                setCwd(path);
                setBase(null);
              }}
              placeholder="Choose folder"
            />
            {branches?.current && (
              <>
                <span className="muted">Base branch</span>
                <BranchPicker current={branches.current} branches={branches.branches ?? []} value={startBase} onChange={setBase} />
              </>
            )}
          </>
        )}
      </div>
      {busy && <p className="muted">Stop the current turn or wait for it to finish before handing over.</p>}
      {acrossHosts && !destinationOnline && (
        <p className="muted" role="status">
          {hostName(state, host)} is offline.
        </p>
      )}
      {error && (
        <p className="bad small" role="alert">
          {error}
        </p>
      )}
      <div className="popover-footer">
        <button type="button" className="btn-text" disabled={pending} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={pending || busy || !changed || !valid || !sourceOnline || !destinationOnline || (acrossHosts && (!cwd || !!branches?.missing))}
          onClick={submit}
        >
          {pending ? "Handing over…" : "Handover"}
        </button>
      </div>
    </AnchoredPopover>
  );
}
