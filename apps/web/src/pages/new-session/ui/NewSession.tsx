import { useEffect, useMemo, useRef, useState } from "react";
import { leadingMention } from "@/entities/agent";
import { draftOf, keepDraft } from "@/entities/draft";
import {
  accountChoices,
  accountName,
  type Choice,
  choiceOnEngine,
  DEFAULT_ACCOUNT,
  ENGINES,
  isAgentHome,
  loadChoice,
  loadDefaults,
  loadFolder,
  loadHost,
  modelName,
  PERMISSIONS,
  pickerEngines,
  readRecent,
  rememberSession,
  STANDARD_SPEED,
  setupSettings,
  shownEffort,
  validChoice,
} from "@/entities/engine";
import { type Actions, accountsOn, branchKey, homeOn, hostName, hostOnline, modelsOn, type State, type UploadTarget } from "@/entities/yard";
import { Composer, type ComposerDraft } from "@/features/composer";
import { EngineNotice, LoginDialog } from "@/features/engine-login";
import { AccountPicker, BranchPicker, EffortPicker, FolderPicker, HostPicker, ModelPicker, PermissionPicker } from "@/features/session-setup";
import type { UsageAccount } from "@/features/usage-meters";
import { type Agent, type Attachment, type Engine, hostOf, type Permission, type SessionMeta } from "@/shared/api";

const NEW_TASK_DRAFT = "new";

export function NewSession({
  state,
  actions,
  parent,
  onUsageAccount,
}: {
  state: State;
  actions: Actions;
  parent?: SessionMeta;
  onUsageAccount(account: UsageAccount): void;
}) {
  const [host, setHost] = useState(() => (parent ? hostOf(parent) : loadHost()));
  const target = parent ? hostOf(parent) : host === "local" || !state.connected || state.hosts.some((h) => h.id === host) ? host : "local";
  const draftKey = parent ? `new:${parent.id}` : NEW_TASK_DRAFT;
  const online = hostOnline(state, target);
  const models = modelsOn(state, target);
  const home = homeOn(state, target);
  const workspace = state.workspace[target] || home;
  const [loggingIn, setLoggingIn] = useState(false);
  const [choice, setChoice] = useState<Choice>(() => loadChoice(modelsOn(state, target), target, host));
  const choicePicked = useRef(false);
  const choose = (next: Choice) => {
    choicePicked.current = true;
    setChoice(next);
  };
  const [speed, setSpeed] = useState(STANDARD_SPEED.id);
  const tiers = choice.engine === "codex" ? models.codex?.find((model) => model.id === choice.model)?.serviceTiers : undefined;
  const serviceTier = tiers?.length ? (tiers.find((tier) => tier.id === speed)?.id ?? STANDARD_SPEED.id) : undefined;
  const accounts = accountsOn(state, target);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const pickKey = (engine: Engine) => `yard.account.${target}.${engine}`;
  const pickOf = (engine: Engine): string => {
    const wanted = picked[pickKey(engine)] ?? localStorage.getItem(pickKey(engine)) ?? DEFAULT_ACCOUNT;
    return accountChoices(accounts, engine).some((a) => a.id === wanted) ? wanted : DEFAULT_ACCOUNT;
  };
  const picks = Object.fromEntries(ENGINES.map((e) => [e, pickOf(e)])) as Record<Engine, string>;
  const selectedAccount = picks[choice.engine];
  useEffect(() => onUsageAccount({ host: target, engine: choice.engine, account: selectedAccount }), [onUsageAccount, target, choice.engine, selectedAccount]);
  const pickAccount = (engine: Engine, id: string) => {
    localStorage.setItem(pickKey(engine), id);
    setPicked({ ...picked, [pickKey(engine)]: id });
    const next = engine === choice.engine ? null : choiceOnEngine(models, engine, choice.effort);
    if (next) choose(next);
  };
  const [permission, setPermission] = useState<Permission>(() => {
    const saved = localStorage.getItem("yard.permission");
    return PERMISSIONS.some((p) => p.id === saved) ? (saved as Permission) : "ask";
  });
  const [cwd, setCwd] = useState(() => parent?.repo || parent?.cwd || loadFolder(target));
  const previousTarget = useRef(target);
  const [base, setBase] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => setPending(false), [state.errorCount, state.connected]);
  const sent = useRef(false);
  sent.current = pending;
  useEffect(
    () => () => {
      if (!sent.current) return;
      draftOf<ComposerDraft>(draftKey)?.files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
      keepDraft(draftKey, null);
    },
    [draftKey],
  );
  useEffect(() => {
    const changed = previousTarget.current !== target;
    if (changed) choicePicked.current = false;
    setChoice((current) => {
      const next =
        changed || (!choicePicked.current && loadDefaults("sessions")?.host === host) ? loadChoice(models, target, host) : validChoice(models, current);
      return next.engine === current.engine && next.model === current.model && next.effort === current.effort ? current : next;
    });
    if (previousTarget.current !== target) setCwd(loadFolder(target) || workspace);
    else setCwd((current) => current || loadFolder(target) || workspace);
    previousTarget.current = target;
  }, [models, target, workspace]);

  const recent = useMemo(() => {
    const fromSessions = Object.values(state.sessions)
      .filter((s) => hostOf(s) === target && !s.agent && !isAgentHome(s.cwd))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => s.repo || s.cwd);
    return [...new Set([...readRecent(target), ...fromSessions])].slice(0, 12);
  }, [state.sessions, target]);

  const branchList = state.branches[branchKey(target, cwd)];
  useEffect(() => {
    if (!cwd || !online) return;
    actions.loadBranches(cwd, target);
  }, [cwd, target, online]);
  useEffect(() => setBase(null), [cwd, target]);
  const isRepo = !!branchList?.current;
  const inheritedBase = parent?.repo === cwd && parent?.branch && branchList?.branches?.includes(parent.branch) ? parent.branch : "";
  const startBase = base ?? inheritedBase;
  const gone = !!branchList?.missing;

  const start = async (text: string, attachments: Attachment[]) => {
    if (/^\/login\s*$/.test(text.trim()) && !attachments.length) {
      setLoggingIn(true);
      return;
    }
    if (/^\/connect\s*$/.test(text.trim()) && !attachments.length) {
      actions.go({ page: "connectors" });
      return;
    }
    const routed = parent ? null : leadingMention(text, state.agents);
    if (routed) {
      if (!routed.rest && !attachments.length) return false;
      setPending(true);
      const r = await actions.askAgent(
        routed.agent.id,
        routed.rest,
        attachments.map((a) => a.id),
      );
      setPending(false);
      if (r.error) {
        setAgentError(r.error);
        return false;
      }
      keepDraft(draftKey, null);
      return;
    }
    setAgentError(null);
    rememberSession({ ...choice, host: target, cwd });
    localStorage.setItem("yard.permission", permission);
    setPending(true);
    actions.create({
      ...choice,
      serviceTier,
      permission,
      account: picks[choice.engine] === DEFAULT_ACCOUNT ? undefined : picks[choice.engine],
      cwd,
      text,
      worktree: true,
      base: startBase || undefined,
      host: target === "local" ? undefined : target,
      parent: parent?.id,
      attachments: attachments.length ? attachments.map((a) => a.id) : undefined,
    });
  };
  const uploadTarget = useMemo<UploadTarget>(() => (target === "local" ? {} : { host: target }), [target]);
  const [agentError, setAgentError] = useState<string | null>(null);
  const toAgent = (agent: Agent) => `Goes to ${agent.name}`;

  return (
    <div className="new">
      <div className="new-inner">
        <h1>{parent ? "New linked session" : "What should we work on?"}</h1>
        {parent && (
          <button type="button" className="btn-text" onClick={() => actions.go({ page: "session", id: parent.id })}>
            Open parent {parent.title}
          </button>
        )}
        <Composer
          placeholder="Describe the task"
          rows={1}
          large
          keepText
          draft={draftKey}
          target={uploadTarget}
          skills={{ host: target, cwd, load: actions.listSkills }}
          upload={actions.upload}
          transcribe={actions.transcribe}
          voiceReady={actions.voiceReady}
          onSubmit={start}
          voice={{ scope: draftKey, cue: null, approval: false, carry: true }}
          mentions={parent ? undefined : state.agents}
          mentionHint={toAgent}
          settings={setupSettings(
            modelName(models, choice.engine, choice.model),
            accountName(accounts, choice.engine, selectedAccount),
            shownEffort(models, choice.engine, choice.model, choice.effort),
            permission,
          )}
          busy={pending || !online || !choice.model || !cwd || gone}
        >
          <ModelPicker
            models={models}
            value={choice}
            engines={pickerEngines(models, choice.engine)}
            onChange={choose}
            speed={{ value: speed, onChange: setSpeed }}
            accounts={picks}
          />
          <AccountPicker
            state={state}
            host={target}
            engine={choice.engine}
            account={picks[choice.engine]}
            onPick={pickAccount}
            onManage={() => actions.go({ page: "hosts", host: target, tab: "engines" })}
          />
          <EffortPicker models={models} value={choice} onChange={(effort) => choose({ ...choice, effort })} />
          <PermissionPicker engine={choice.engine} value={permission} onChange={setPermission} />
        </Composer>
        <div className="new-chips">
          {parent ? (
            <span className="muted small">{hostName(state, target)}</span>
          ) : (
            <HostPicker state={state} value={target} onChange={setHost} onAddHost={() => actions.go({ page: "hosts" })} />
          )}
          <FolderPicker
            host={target}
            home={home}
            workspace={workspace}
            value={cwd}
            recent={recent}
            dirs={state.dirs}
            listDirs={actions.listDirs}
            onChange={setCwd}
          />
          {isRepo && <BranchPicker current={branchList.current!} branches={branchList.branches ?? []} value={startBase} onChange={setBase} />}
          <span className="spacer" />
          {target !== "local" && !online ? (
            <span className="muted small">{hostName(state, target)} is offline</span>
          ) : (
            cwd &&
            branchList &&
            (gone ? (
              <span className="bad small">This folder no longer exists</span>
            ) : (
              <span className="muted small">{isRepo ? "New worktree" : "Works in the folder itself"}</span>
            ))
          )}
        </div>
        {agentError && (
          <div className="small error-line" role="alert">
            {agentError}
          </div>
        )}
        <EngineNotice state={state} host={target} engine={choice.engine} account={picks[choice.engine]} onLogin={() => setLoggingIn(true)} />
        {loggingIn && (
          <LoginDialog
            state={state}
            actions={actions}
            host={target}
            engine={choice.engine}
            account={picks[choice.engine]}
            onClose={() => setLoggingIn(false)}
          />
        )}
      </div>
    </div>
  );
}
