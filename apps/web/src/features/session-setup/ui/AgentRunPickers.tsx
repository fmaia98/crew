import { agentChoice, agentHost } from "@/entities/agent";
import { accountChoices, choiceOnEngine, DEFAULT_ACCOUNT, pickerEngines } from "@/entities/engine";
import { type Actions, accountsOn, modelsOn, type State } from "@/entities/yard";
import type { Agent, Engine } from "@/shared/api";
import { AccountPicker } from "./AccountPicker";
import { EffortPicker } from "./EffortPicker";
import { HostPicker } from "./HostPicker";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";

export function AgentRunPickers({
  state,
  actions,
  agent,
  save,
  onHost,
  speed,
}: {
  state: State;
  actions: Actions;
  agent: Agent;
  save(patch: Partial<Agent>): Promise<string | null>;
  onHost?(host: string): void;
  speed?: { value: string; onChange(value: string): void; nextTurn?: boolean };
}) {
  const host = agentHost(agent);
  const models = modelsOn(state, host);
  const choice = agentChoice(agent, models);
  const engines = pickerEngines(models, choice.engine);
  const accounts = accountsOn(state, host);
  const account = accountChoices(accounts, choice.engine).some((a) => a.id === agent.account) ? agent.account : DEFAULT_ACCOUNT;
  const pickModel = (next: { engine: Engine; model: string; effort: string }) => {
    if (next.engine === choice.engine && next.model === choice.model && next.effort === choice.effort) return;
    void save({ engine: next.engine, model: next.model, effort: next.effort, ...(next.engine !== agent.engine ? { account: DEFAULT_ACCOUNT } : {}) });
  };
  return (
    <>
      {onHost && <HostPicker state={state} value={host} onChange={onHost} onAddHost={() => actions.go({ page: "hosts" })} />}
      <ModelPicker models={models} value={choice} engines={engines} onChange={pickModel} speed={speed} accounts={{ [choice.engine]: account }} />
      {accountChoices(accounts, choice.engine).length > 1 && (
        <AccountPicker
          state={state}
          host={host}
          engine={choice.engine}
          account={account}
          engines={engines}
          onPick={(engine, id) => {
            const next = engine === choice.engine ? null : choiceOnEngine(models, engine, choice.effort);
            if (id !== account || next) void save({ account: id, ...(next ?? {}) });
          }}
          onManage={() => actions.go({ page: "hosts", host, tab: "engines" })}
        />
      )}
      <EffortPicker models={models} value={choice} onChange={(effort) => effort !== choice.effort && void save({ effort })} />
      <PermissionPicker
        engine={choice.engine}
        value={agent.permission}
        onChange={(permission) => permission !== agent.permission && void save({ permission })}
      />
    </>
  );
}
