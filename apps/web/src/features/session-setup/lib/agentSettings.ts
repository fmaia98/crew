import { agentChoice, agentHost } from "@/entities/agent";
import { accountChoices, accountName, modelName, setupSettings, shownEffort } from "@/entities/engine";
import { accountsOn, modelsOn, type State } from "@/entities/yard";
import type { Agent } from "@/shared/api";

export function agentSettings(state: State, agent: Agent) {
  const host = agentHost(agent);
  const models = modelsOn(state, host);
  const c = agentChoice(agent, models);
  const accounts = accountsOn(state, host);
  const account = accountChoices(accounts, c.engine).length > 1 ? accountName(accounts, c.engine, agent.account) : "";
  return setupSettings(modelName(models, c.engine, c.model), account, shownEffort(models, c.engine, c.model, c.effort), agent.permission);
}
