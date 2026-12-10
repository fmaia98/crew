// Plan usage, as meters. Each engine reports its limits in its own shape
// (see Usage in protocol.ts); this turns them into one list of meters so the
// picker and the sidebar strip draw them the same way.
import type { AccountEntry, CodexLimit, Engine, LimitWindow, Usage } from "./protocol";
import { ENGINES, ENGINE_NAME } from "./engines";

/** Claude and Codex report their plan's windows, Grok its credit allowance;
 *  OpenCode Go its three windows; Antigravity a 5-hour and a weekly window per
 *  model group (`agy usage`); Gemini reports none. */
export const reportsLimits = (engine: Engine) => engine === "claude" || engine === "codex" || engine === "grok" || engine === "opencode" || engine === "antigravity";

/** Whether an added account can report its limits. `agy usage` reads only
 *  Antigravity's default sign-in, so its added accounts never do, and a chip
 *  of theirs would stay empty. */
const addedAccountsReport = (engine: Engine) => engine !== "antigravity";

/** The Subscriptions page's note on the engines it cannot show, derived from
 *  the engine list so a newly added engine is not left out of it. */
export function noLimitsNote(engines: Engine[] = ENGINES): string {
  const names = engines.filter((e) => !reportsLimits(e)).map((e) => ENGINE_NAME[e]);
  if (!names.length) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${list} ${names.length === 1 ? "doesn't" : "don't"} report subscription limits.`;
}

export type Level = "ok" | "warn" | "high";

export interface Meter {
  key: string;
  /** "5-hour", "Week", "Week · Sonnet". */
  label: string;
  /** A longer name for the popover, when "Weekly · all models" would be wrong. */
  title?: string;
  /** 0 to 100. */
  percent: number;
  /** Epoch milliseconds, when the engine said. */
  resetsAt: number | null;
  level: Level;
}

/** Amber above 70%, red above 90%. */
export const levelOf = (percent: number): Level => (percent > 90 ? "high" : percent > 70 ? "warn" : "ok");

const clamp = (n: number) => Math.max(0, Math.min(100, n));
export const percentText = (percent: number) => `${Math.round(clamp(percent))}%`;

/** Engines send epoch seconds; a value too big to be seconds is already ms. */
const toMs = (at: number | null | undefined): number | null => {
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  return at > 1e12 ? at : at * 1000;
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "resets in 2 h 10 min", or "" when the engine gave no reset time. */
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

/** "Resets 2:50 PM · in 1 h 35 min" (a day name and date when not today). */
export function resetText(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return "Reset time not reported";
  const when = (new Date(resetsAt).toDateString() === new Date(now).toDateString() ? timeOfDay : dateAndTime).format(resetsAt);
  return `Resets ${when} · ${formatReset(resetsAt, now).replace(/^resets /, "")}`;
}

/** The engines report usage only while they run, so a figure can outlive its
 *  window. Once the reset time has passed nothing has been used since (that
 *  would have come with a newer reset time), so the window is empty again. */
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

/** The SDK's window names that are not a plan limit of their own. */
const NOT_A_LIMIT = new Set(["seven_day_oauth_apps", "seven_day_overage_included"]);

/** One Codex limit's windows; another limit than the main one is named. */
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

/** An engine's meters, the 5-hour window first, then the week, then per-model
 *  weeks, then any other window the engine named. With `now`, windows whose
 *  reset time has passed read as empty. */
export function metersFor(engine: Engine, usage: Usage, now?: number): Meter[] {
  if (engine === "codex") {
    const c = usage.codex;
    if (!c) return [];
    const out = codexMeters(c, null, now);
    // Every limit by id, the main one among them: only the others are new.
    for (const [id, other] of Object.entries(c.byLimitId ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
      if (!other || id === (c.limitId ?? "codex")) continue;
      out.push(...codexMeters({ limitId: id, ...other }, other.limitName || other.normalModelSlug || id, now));
    }
    return out;
  }
  if (engine === "gemini") return [];
  if (engine === "antigravity") {
    // Named by yardd ("5-hour · Gemini"); each group's 5-hour, then its week.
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
  // An older yardd sent only the two fractions.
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
    // Grok's allowance is credits for a billing period, not a model window.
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
  // Rows the usage report named that the UI has no name of its own for. An
  // unnamed one (a turn event's `overage`) is not a limit of its own.
  for (const key of Object.keys(windows).sort()) {
    const label = windows[key].label;
    if (label && !NOT_A_LIMIT.has(key)) add(key, label);
  }
  return out;
}

/** An Antigravity window's model group: its label after "5-hour · ". */
const groupOf = (w: LimitWindow) => w.label?.split(" · ").slice(1).join(" · ") ?? "";
const isFiveHour = (w: LimitWindow) => w.label?.startsWith("5-hour") ?? false;

/** The free resets an engine grants that are still to use (Codex's "Full
 *  reset" credits): how many, and when the first of them expires. */
export function fullResets(engine: Engine, usage: Usage, now: number): { count: number; title: string; expiresAt: number | null } | null {
  if (engine !== "codex") return null;
  const summary = usage.codex?.resetCredits;
  const listed = (summary?.credits ?? []).filter((c) => c && (c.status ?? "available") === "available");
  const live = listed.filter((c) => {
    const expires = toMs(c.expiresAt);
    return expires == null || expires > now;
  });
  // Codex's rows are details only: null when just the count is known, and the
  // backend may cap them below `availableCount`. The count is the total, less
  // any listed credit that has expired since it was read.
  const count = typeof summary?.availableCount === "number" ? summary.availableCount - (listed.length - live.length) : live.length;
  if (count <= 0) return null;
  const expiries = live.map((c) => toMs(c.expiresAt)).filter((x): x is number => x != null);
  return { count, title: live[0]?.title || "Full reset", expiresAt: expiries.length ? Math.min(...expiries) : null };
}

/** One kind of reset an account holds, as the card lists it: "Full reset"
 *  (refills the 5-hour window and the week) or a model's ("Fable reset"). */
export interface ResetGroup {
  /** "claude:Full reset", "codex". */
  key: string;
  name: string;
  count: number;
  /** The grant or credit to spend: the one that expires first. Null when
   *  Codex gave only a count (it then spends the next one itself). */
  id: string | null;
  /** Epoch ms of the first to expire. */
  expiresAt: number | null;
  /** Meter keys it refills (see metersFor), for the confirm's "37% → 0". */
  clears: string[];
}

/** Every reset an account can use now, by kind, the one expiring first first;
 *  and how many it has spent (Claude lists its spent grants). */
export function resetGroups(engine: Engine, usage: Usage, now: number): { groups: ResetGroup[]; spent: number } {
  if (engine === "codex") {
    const r = fullResets(engine, usage, now);
    if (!r) return { groups: [], spent: 0 };
    const live = (usage.codex?.resetCredits?.credits ?? [])
      .filter((c) => c && (c.status ?? "available") === "available" && (toMs(c.expiresAt) ?? Infinity) > now)
      .sort((a, b) => (toMs(a.expiresAt) ?? Infinity) - (toMs(b.expiresAt) ?? Infinity));
    // A Codex reset empties every window of the main limit.
    return { groups: [{ key: "codex", name: r.title, count: r.count, id: live[0]?.id ?? null, expiresAt: r.expiresAt, clears: ["primary", "secondary"] }], spent: 0 };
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
  // Full resets first, then the others by name.
  const groups = [...byName.values()].sort((a, b) => Number(b.clears.includes("seven_day")) - Number(a.clears.includes("seven_day")) || a.name.localeCompare(b.name));
  return { groups, spent };
}

/** One row group of the sidebar strip: an engine under one account, as one host reported it. */
export interface StripGroup {
  engine: Engine;
  /** The account's name; null for Default. */
  account: string | null;
  host: string;
  /** In the shape `metersFor(engine, usage)` reads. */
  usage: Usage;
  /** False for an added account no host has reported limits for yet: it is
   *  listed anyway, so every account is in the strip. */
  reported: boolean;
}

/** A host the sidebar shows, with what it knows about the plan limits. */
export interface UsageSource {
  host: string;
  usage: Usage;
  accounts: AccountEntry[];
}

/** How recent a report is: its windows' reset times, shortest window first,
 *  then how much is used. */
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

/** Whether report `a` came after `b`, as far as the reports tell: the same
 *  subscription's next window resets later, and inside one window use only
 *  grows. With no reset times to compare it cannot tell, and says no. */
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

/** What the sidebar strip shows: each engine and account once (an account is
 *  matched across hosts by name, since each host gives it its own id), from
 *  the shown host that reported it last, else the first one listed. A login
 *  is the same subscription on every machine, so one host's figures stand for
 *  all. Engines in the order given, Default first, then accounts as they appear. */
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
  // Every added account is listed, reported or not, and so is Default next
  // to them: with two accounts, the one missing must not look like the only one.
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
