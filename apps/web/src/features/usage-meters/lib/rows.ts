import { DEFAULT_ACCOUNT, ENGINE_NAME, ENGINES, type Meter, metersFor, reportsLimits, stripGroups, type UsageSource } from "@/entities/engine";
import type { Engine, EngineStates } from "@/shared/api";

const LIMIT_ENGINES = ENGINES.filter(reportsLimits);
export const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export const resetWord = (name: string) => (name === "Full reset" || name === "Partial reset" ? name.toLowerCase() : name);

export type SubscriptionSource = UsageSource & { name?: string; engines?: EngineStates; online?: boolean };
export type UsageAccount = { host: string; engine: Engine; account: string };

export function subscriptionRows(sources: SubscriptionSource[], now: number) {
  const groups = stripGroups(sources, [...LIMIT_ENGINES]);
  for (const source of sources)
    for (const engine of LIMIT_ENGINES) {
      if (source.engines?.[engine]?.installed && !groups.some((g) => g.engine === engine && g.account === null))
        groups.push({ engine, account: null, host: source.host, usage: {}, reported: false });
    }
  return groups.map((g) => {
    const available = sources.filter((s) =>
      g.account === null
        ? !!s.engines?.[g.engine]?.installed || !!(s.usage as Record<string, unknown>)[g.engine]
        : s.accounts.some((a) => a.engine === g.engine && a.name.toLowerCase() === g.account!.toLowerCase()),
    );
    const reportSource = sources.find((s) => s.host === g.host);
    const account =
      g.account === null ? undefined : reportSource?.accounts.find((a) => a.engine === g.engine && a.name.toLowerCase() === g.account!.toLowerCase());
    const login = account ? reportSource?.engines?.accounts?.[account.id] : reportSource?.engines?.[g.engine];
    return {
      ...g,
      key: `${g.engine}:${g.account ?? "default"}`,
      name: `${ENGINE_NAME[g.engine]} · ${g.account ?? "Default"}`,
      loggedIn: login?.loggedIn,
      identity: login?.account || (login?.loggedIn === false ? "Needs sign-in" : ""),
      hosts: available,
      meters: metersFor(g.engine, g.usage, now),
    };
  });
}

export function chipMeter(row: Row): Meter | undefined {
  if (row.loggedIn === false) return undefined;
  return [...row.meters].sort((a, b) => b.percent - a.percent)[0];
}

export type Row = ReturnType<typeof subscriptionRows>[number];
export type ResetAnswer = { outcome?: string; error?: string };

export function target(row: Row, sources: SubscriptionSource[]) {
  const host = sources.find((s) => s.host === row.host && s.online !== false) ?? row.hosts.find((s) => s.online !== false);
  const account =
    row.account == null ? DEFAULT_ACCOUNT : host?.accounts.find((a) => a.engine === row.engine && a.name.toLowerCase() === row.account!.toLowerCase())?.id;
  return host && account ? { host: host.host, account } : null;
}
