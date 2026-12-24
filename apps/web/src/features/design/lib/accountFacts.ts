import { DEFAULT_ACCOUNT, type Level, metersFor, usageForAccount } from "@/entities/engine";
import type { DesignAccount, EngineStates, Usage } from "@/shared/api";

const PLANS: Record<string, string> = { max: "Max", team: "Team", pro: "Pro", enterprise: "Enterprise" };

export function planName(type: string | null | undefined): string | null {
  if (!type) return null;
  return `Claude ${PLANS[type] ?? type[0].toUpperCase() + type.slice(1)}`;
}

const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export interface AccountFacts {
  plan: string | null;
  login: string | null;
  loggedOut: boolean;
  meters: { label: "5h" | "Week"; left: number; level: Level; resetsAt: number | null }[];
  low: string | null;
}

export function accountFacts(account: string, engines: EngineStates | undefined, usage: Usage, now: number): AccountFacts {
  const e = account === DEFAULT_ACCOUNT ? engines?.claude : engines?.accounts?.[account];
  const meters = metersFor("claude", usageForAccount(usage, "claude", account), now)
    .filter((m) => m.key === "five_hour" || m.key === "seven_day")
    .map((m) => ({
      label: m.key === "five_hour" ? ("5h" as const) : ("Week" as const),
      left: Math.round(100 - m.percent),
      level: m.level,
      resetsAt: m.resetsAt,
    }));
  const tight = meters.find((m) => m.level !== "ok");
  const low = tight
    ? `Low on ${tight.label === "5h" ? "5-hour" : "weekly"} usage${tight.resetsAt ? `, resets ${timeOfDay.format(tight.resetsAt)}` : ""}`
    : null;
  return { plan: planName(e?.plan), login: e?.loggedIn ? (e.account ?? null) : null, loggedOut: e?.loggedIn === false, meters, low };
}

const WINDOW_NAME: Record<string, string> = { five_hour: "5-hour", seven_day: "weekly" };

export function limitTitle(account: string, limit: { window: string | null; resetsAt: number | null }): string {
  const name = (limit.window && WINDOW_NAME[limit.window]) ?? "usage";
  const at = typeof limit.resetsAt === "number" ? ` (resets ${timeOfDay.format(limit.resetsAt > 1e12 ? limit.resetsAt : limit.resetsAt * 1000)})` : "";
  return `${account} hit its ${name} limit${at}`;
}

export function continueOn(rows: DesignAccount[], current: string): DesignAccount | null {
  const left = (a: DesignAccount) => (typeof a.used === "number" ? a.used : 0.5);
  return rows.filter((a) => a.account !== current && a.available !== false).sort((a, b) => left(a) - left(b))[0] ?? null;
}
