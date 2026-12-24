import type { AccountEntry, Engine, Models, Usage } from "@/shared/api";
import { ENGINES } from "./engines";

export const DEFAULT_ACCOUNT = "default";

export interface AccountChoice {
  id: string;
  name: string;
}

export const accountOf = (s: { account?: string } | undefined): string => s?.account || DEFAULT_ACCOUNT;

export function accountChoices(list: AccountEntry[] | undefined, engine: Engine): AccountChoice[] {
  return [{ id: DEFAULT_ACCOUNT, name: "Default" }, ...(list ?? []).filter((a) => a.engine === engine).map((a) => ({ id: a.id, name: a.name }))];
}

export function accountName(list: AccountEntry[] | undefined, engine: Engine, id: string): string {
  return accountChoices(list, engine).find((a) => a.id === id)?.name ?? id;
}

export function accountLabel(list: AccountEntry[] | undefined, s: { engine: Engine; account?: string }): string | null {
  const id = accountOf(s);
  if (id === DEFAULT_ACCOUNT && accountChoices(list, s.engine).length < 2) return null;
  return accountName(list, s.engine, id);
}

export function usageForAccount(usage: Usage, engine: Engine, account: string): Usage {
  if (account === DEFAULT_ACCOUNT) return usage;
  return { [engine]: usage.accounts?.[account] } as Usage;
}

export function usageForPicks(usage: Usage, picks: Partial<Record<Engine, string>>): Usage {
  const out: Usage = { ...usage };
  for (const engine of ENGINES) {
    const account = picks[engine] ?? DEFAULT_ACCOUNT;
    if (account !== DEFAULT_ACCOUNT) (out as any)[engine] = usage.accounts?.[account];
  }
  return out;
}

export function choiceOnEngine(models: Models, engine: Engine, effort: string): { engine: Engine; model: string; effort: string } | null {
  const list = models[engine] ?? [];
  const model = list.find((m) => m.isDefault) ?? list[0];
  if (!model) return null;
  const kept = model.efforts.includes(effort) ? effort : (model.defaultEffort ?? model.efforts[0] ?? effort);
  return { engine, model: model.id, effort: kept };
}
