import type { AccountEntry, CodexLimit, Engine, LimitWindow, Usage } from "@/shared/api";
import { ENGINE_NAME, ENGINES } from "./engines";

export const reportsLimits = (engine: Engine) =>
  engine === "claude" || engine === "codex" || engine === "grok" || engine === "opencode" || engine === "antigravity";

const addedAccountsReport = (engine: Engine) => engine !== "antigravity";

export function noLimitsNote(engines: Engine[] = ENGINES): string {
  const names = engines.filter((e) => !reportsLimits(e)).map((e) => ENGINE_NAME[e]);
  if (!names.length) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${list} ${names.length === 1 ? "doesn't" : "don't"} report subscription limits.`;
}

export type Level = "ok" | "warn" | "high";

export interface Meter {
  key: string;
  label: string;
  title?: string;
  percent: number;
  resetsAt: number | null;
  level: Level;
}

export const levelOf = (percent: number): Level => (percent > 90 ? "high" : percent > 70 ? "warn" : "ok");

const clamp = (n: number) => Math.max(0, Math.min(100, n));
export const percentText = (percent: number) => `${Math.round(clamp(percent))}%`;

const toMs = (at: number | null | undefined): number | null => {
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  return at > 1e12 ? at : at * 1000;
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function formatReset(resetsAt: number | null, now: number): string {
  if (resetsAt == null) return "";
  const left = resetsAt - now;
  if (left <= 0) return "resets now";
  if (left < MIN) return "resets in under a minute";
  const days = Math.floor(left / DAY);
  const hours = Math.floor((left % DAY) / HOUR);
  const mins = Math.floor((left % HOUR) / MIN);
  if (days > 0) return `resets in ${days} d${hours ? ` ${hours} h` : ""}`;
  if (hours > 0) return `resets in ${hours} h${mins ? ` ${mins} min` : ""}`;
  return `resets in ${mins} min`;
}

const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateAndTime = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function resetText(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return "Reset time not reported";
  const when = (new Date(resetsAt).toDateString() === new Date(now).toDateString() ? timeOfDay : dateAndTime).format(resetsAt);
  return `Resets ${when} · ${formatReset(resetsAt, now).replace(/^resets /, "")}`;
}

const meter = (key: string, label: string, percent: number, resetsAt: number | null, now?: number, title?: string): Meter => {
  const named = title ? { title } : {};
  if (resetsAt != null && now != null && resetsAt <= now) return { key, label, ...named, percent: 0, resetsAt: null, level: "ok" };
  const p = clamp(percent);
  return { key, label, ...named, percent: p, resetsAt, level: levelOf(p) };
};

function windowLabel(mins: number | null | undefined, fallback: string): string {
  if (!mins) return fallback;
  if (mins >= 7 * 24 * 60) return "Week";
  if (mins % 60 === 0) return `${mins / 60}-hour`;
  return `${mins} min`;
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const NOT_A_LIMIT = new Set(["seven_day_oauth_apps", "seven_day_overage_included"]);

function codexMeters(c: CodexLimit, name: string | null, now?: number): Meter[] {
  const out: Meter[] = [];
  const prefix = name ? `${c.limitId ?? name}:` : "";
  const add = (key: "primary" | "secondary", fallback: string) => {
    const w = c[key];
    if (!w) return;
    const label = windowLabel(w.windowDurationMins, fallback);
    out.push(meter(`${prefix}${key}`, name ? `${label} · ${name}` : label, w.usedPercent, toMs(w.resetsAt), now));
  };
  add("primary", "5-hour");
  add("secondary", "Week");
  return out;
}

export function metersFor(engine: Engine, usage: Usage, now?: number): Meter[] {
  if (engine === "codex") {
    const c = usage.codex;
    if (!c) return [];
    const out = codexMeters(c, null, now);
    for (const [id, other] of Object.entries(c.byLimitId ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
      if (!other || id === (c.limitId ?? "codex")) continue;
      out.push(...codexMeters({ limitId: id, ...other }, other.limitName || other.normalModelSlug || id, now));
    }
    return out;
  }
  if (engine === "gemini") return [];
  if (engine === "antigravity") {
    const windows = Object.entries(usage.antigravity?.windows ?? {}).sort(([a, x], [b, y]) => (x.order ?? 0) - (y.order ?? 0) || a.localeCompare(b));
    const groups = [...new Set(windows.map(([, w]) => groupOf(w)))];
    return windows
      .filter(([, w]) => w.utilization != null)
      .sort(([, x], [, y]) => groups.indexOf(groupOf(x)) - groups.indexOf(groupOf(y)) || Number(!isFiveHour(x)) - Number(!isFiveHour(y)))
      .map(([key, w]) => meter(key, w.label ?? key, w.utilization! * 100, toMs(w.resetsAt), now));
  }
  const c = usage[engine];
  if (!c) return [];
  const windows: Record<string, LimitWindow> = { ...(c.windows ?? {}) };
  if (engine === "claude" && !c.windows) {
    const old = c as NonNullable<Usage["claude"]>;
    if (old.fiveHour != null) windows.five_hour = { utilization: old.fiveHour, resetsAt: null };
    if (old.sevenDay != null) windows.seven_day = { utilization: old.sevenDay, resetsAt: null };
  }
  const out: Meter[] = [];
  const add = (key: string, label: string, title?: string) => {
    const w = windows[key];
    if (w && w.utilization != null && !out.some((m) => m.key === key)) out.push(meter(key, label, w.utilization * 100, toMs(w.resetsAt), now, title));
  };
  if (engine === "grok") {
    for (const key of Object.keys(windows).sort()) {
      const label = windows[key].label ?? capitalize(key);
      add(key, label, `${label === "Week" ? "Weekly" : label === "Month" ? "Monthly" : label} credits`);
    }
    return out;
  }
  add("five_hour", "5-hour");
  add("seven_day", "Week");
  for (const key of Object.keys(windows).sort()) {
    const m = key.match(/^seven_day_(.+)$/);
    if (m && !NOT_A_LIMIT.has(key)) add(key, windows[key].label ?? `Week · ${capitalize(m[1])}`);
  }
  for (const key of Object.keys(windows).sort()) {
    const label = windows[key].label;
    if (label && !NOT_A_LIMIT.has(key)) add(key, label);
  }
  return out;
}

const groupOf = (w: LimitWindow) => w.label?.split(" · ").slice(1).join(" · ") ?? "";
const isFiveHour = (w: LimitWindow) => w.label?.startsWith("5-hour") ?? false;

export function fullResets(engine: Engine, usage: Usage, now: number): { count: number; title: string; expiresAt: number | null } | null {
  if (engine !== "codex") return null;
  const summary = usage.codex?.resetCredits;
  const listed = (summary?.credits ?? []).filter((c) => c && (c.status ?? "available") === "available");
  const live = listed.filter((c) => {
    const expires = toMs(c.expiresAt);
    return expires == null || expires > now;
  });
  const count = typeof summary?.availableCount === "number" ? summary.availableCount - (listed.length - live.length) : live.length;
  if (count <= 0) return null;
  const expiries = live.map((c) => toMs(c.expiresAt)).filter((x): x is number => x != null);
  return { count, title: live[0]?.title || "Full reset", expiresAt: expiries.length ? Math.min(...expiries) : null };
}

export interface ResetGroup {
  key: string;
  name: string;
  count: number;
  id: string | null;
  expiresAt: number | null;
  clears: string[];
}

export function resetGroups(engine: Engine, usage: Usage, now: number): { groups: ResetGroup[]; spent: number } {
  if (engine === "codex") {
    const r = fullResets(engine, usage, now);
    if (!r) return { groups: [], spent: 0 };
    const live = (usage.codex?.resetCredits?.credits ?? [])
      .filter((c) => c && (c.status ?? "available") === "available" && (toMs(c.expiresAt) ?? Infinity) > now)
      .sort((a, b) => (toMs(a.expiresAt) ?? Infinity) - (toMs(b.expiresAt) ?? Infinity));
    return {
      groups: [{ key: "codex", name: r.title, count: r.count, id: live[0]?.id ?? null, expiresAt: r.expiresAt, clears: ["primary", "secondary"] }],
      spent: 0,
    };
  }
  if (engine !== "claude") return { groups: [], spent: 0 };
  const grants = usage.claude?.resets ?? [];
  const spent = grants.reduce((n, g) => n + Math.max(0, (g.total ?? 0) - (g.left ?? 0)), 0);
  const byName = new Map<string, ResetGroup>();
  const live = grants
    .filter((g) => g.left > 0 && (toMs(g.endsAt) ?? Infinity) > now)
    .sort((a, b) => (toMs(a.endsAt) ?? Infinity) - (toMs(b.endsAt) ?? Infinity));
  for (const g of live) {
    const had = byName.get(g.name);
    if (had) had.count += g.left;
    else byName.set(g.name, { key: `claude:${g.name}`, name: g.name, count: g.left, id: g.id, expiresAt: toMs(g.endsAt), clears: [...g.clears] });
  }
  const groups = [...byName.values()].sort(
    (a, b) => Number(b.clears.includes("seven_day")) - Number(a.clears.includes("seven_day")) || a.name.localeCompare(b.name),
  );
  return { groups, spent };
}

export interface StripGroup {
  engine: Engine;
  account: string | null;
  host: string;
  usage: Usage;
  reported: boolean;
}

export interface UsageSource {
  host: string;
  usage: Usage;
  accounts: AccountEntry[];
}

function freshness(engine: Engine, usage: Usage): { resets: (number | null)[]; used: number } {
  if (engine === "codex") {
    const c = usage.codex;
    return { resets: [toMs(c?.primary?.resetsAt), toMs(c?.secondary?.resetsAt)], used: (c?.primary?.usedPercent ?? 0) + (c?.secondary?.usedPercent ?? 0) };
  }
  const w = (engine === "grok" ? usage.grok?.windows : engine === "antigravity" ? usage.antigravity?.windows : usage.claude?.windows) ?? {};
  if (engine === "grok" || engine === "antigravity") {
    const all = Object.values(w).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (engine === "antigravity") return { resets: all.map((x) => toMs(x.resetsAt)), used: all.reduce((n, x) => n + (x?.utilization ?? 0), 0) };
    return { resets: [toMs(all[0]?.resetsAt)], used: all.reduce((n, x) => n + (x?.utilization ?? 0), 0) };
  }
  return {
    resets: [toMs(w.five_hour?.resetsAt), toMs(w.seven_day?.resetsAt)],
    used: (w.five_hour?.utilization ?? 0) + (w.seven_day?.utilization ?? 0),
  };
}

function newer(engine: Engine, a: Usage, b: Usage): boolean {
  const fa = freshness(engine, a);
  const fb = freshness(engine, b);
  let known = false;
  for (let i = 0; i < fa.resets.length; i++) {
    const x = fa.resets[i];
    const y = fb.resets[i];
    if (x == null || y == null) continue;
    known = true;
    if (x !== y) return x > y;
  }
  return known && fa.used > fb.used;
}

export function stripGroups(sources: UsageSource[], engines: Engine[]): StripGroup[] {
  engines = engines.filter(reportsLimits);
  const found = new Map<string, StripGroup>();
  const offer = (key: string, group: StripGroup) => {
    if (metersFor(group.engine, group.usage).length === 0) return;
    group.reported = true;
    const had = found.get(key);
    if (!had || newer(group.engine, group.usage, had.usage)) found.set(key, group);
  };
  for (const { host, usage, accounts } of sources) {
    for (const engine of engines) {
      offer(`${engine}\0`, { engine, account: null, host, usage: { [engine]: (usage as Record<string, unknown>)[engine] } as Usage, reported: false });
      for (const a of accounts) {
        if (a.engine !== engine) continue;
        offer(`${engine}\0${a.name.toLowerCase()}`, { engine, account: a.name, host, usage: { [engine]: usage.accounts?.[a.id] } as Usage, reported: false });
      }
    }
  }
  for (const { host, accounts } of sources) {
    for (const a of accounts) {
      if (!engines.includes(a.engine) || !addedAccountsReport(a.engine)) continue;
      const key = `${a.engine}\0${a.name.toLowerCase()}`;
      if (!found.has(key)) found.set(key, { engine: a.engine, account: a.name, host, usage: {} as Usage, reported: false });
      if (!found.has(`${a.engine}\0`)) found.set(`${a.engine}\0`, { engine: a.engine, account: null, host, usage: {} as Usage, reported: false });
    }
  }
  const all = [...found.values()];
  return engines.flatMap((engine) => {
    const mine = all.filter((g) => g.engine === engine);
    return [...mine.filter((g) => g.account === null), ...mine.filter((g) => g.account !== null)];
  });
}
