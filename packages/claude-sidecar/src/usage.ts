export interface UsageWindow {
  utilization: number;
  resetsAt: number | null;
  label?: string;
}

export interface ClaudeUsage {
  status?: string;
  windows: Record<string, UsageWindow>;
  resets?: ClaudeReset[];
}

function seconds(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const ms = Date.parse(v);
    if (!Number.isNaN(ms)) return ms / 1000;
  }
  return null;
}

export function fiveHourResumeAt(info: any): number | null {
  if (info?.status !== "rejected" || info.rateLimitType !== "five_hour") return null;
  const reset = seconds(info.resetsAt ?? info.resets_at);
  return reset === null ? null : Math.ceil(reset * 1000);
}

function windowOf(raw: any): UsageWindow | null {
  const utilization = raw?.utilization;
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return null;
  return { utilization, resetsAt: seconds(raw.resetsAt ?? raw.resets_at) };
}

export function mergeUsage(prev: ClaudeUsage | null, info: any): ClaudeUsage {
  const windows: Record<string, UsageWindow> = { ...(prev?.windows ?? {}) };
  const unified = info?.unifiedWindows;
  if (unified && typeof unified === "object") {
    for (const [name, raw] of Object.entries(unified)) {
      const w = windowOf(raw);
      if (w) windows[name] = w;
    }
  }
  if (typeof info?.rateLimitType === "string") {
    const w = windowOf(info);
    if (w) windows[info.rateLimitType] = w;
  }
  const status = typeof info?.status === "string" ? info.status : prev?.status;
  return status === undefined ? { windows } : { status, windows };
}

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const GROUPS: Record<string, string> = { session: "Session", weekly: "Week", daily: "Day", monthly: "Monthly" };

export function fromUsageReport(report: any): ClaudeUsage | null {
  const limits = report?.rate_limits?.limits;
  if (!Array.isArray(limits)) return null;
  const windows: Record<string, UsageWindow> = {};
  for (const l of limits) {
    if (typeof l?.percent !== "number" || !Number.isFinite(l.percent)) continue;
    const model = l.scope?.model?.display_name ?? l.scope?.model?.id;
    const surface = l.scope?.surface?.display_name;
    let key: string | null = null;
    let label: string | undefined;
    if (l.kind === "session") key = "five_hour";
    else if (l.kind === "weekly_all") key = "seven_day";
    else if (l.kind === "weekly_scoped" && typeof model === "string") {
      const family = model
        .trim()
        .split(/[\s-]+/)[0]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
      if (family) key = `seven_day_${family}`;
    } else if (l.kind === "weekly_scoped" && typeof surface === "string" && slug(surface)) {
      key = `seven_day_${slug(surface)}`;
      label = `Week · ${surface.trim()}`;
    } else if (typeof l.kind === "string" && slug(l.kind)) {
      const scope = typeof model === "string" ? model : typeof surface === "string" ? surface : "";
      key = scope ? `${slug(l.kind)}_${slug(scope)}` : slug(l.kind);
      const words = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
      const group = typeof l.group === "string" && l.group ? (GROUPS[l.group] ?? words(l.group)) : words(l.kind);
      label = scope ? `${group} · ${scope.trim()}` : group;
    }
    if (!key || windows[key]) continue;
    windows[key] = { utilization: l.percent / 100, resetsAt: seconds(l.resets_at), ...(label ? { label } : {}) };
  }
  return Object.keys(windows).length ? { windows } : null;
}

export interface ClaudeReset {
  id: string;
  name: string;
  label: string;
  left: number;
  total: number;
  endsAt: number | null;
  clears: string[];
  usableNow: boolean;
  givesBackWeekly: boolean;
}

function resetName(label: string, clears: string[]): string {
  if (clears.includes("seven_day")) return "Full reset";
  const model = label.match(/\b(Fable|Opus|Sonnet|Haiku)\b/i)?.[1];
  return model ? `${model[0].toUpperCase()}${model.slice(1).toLowerCase()} reset` : "Partial reset";
}

export function fromResetStatus(status: any): ClaudeReset[] | null {
  if (!status || typeof status !== "object" || status.eligible !== true || !Array.isArray(status.grants)) return null;
  const out: ClaudeReset[] = [];
  for (const g of status.grants) {
    if (typeof g?.id !== "string" || !g.id) continue;
    const clears = Array.isArray(g.clears) ? g.clears.filter((c: unknown): c is string => typeof c === "string") : [];
    const label = typeof g.label === "string" ? g.label : "";
    const left = Number.isInteger(g.resets_left) && g.resets_left > 0 ? g.resets_left : 0;
    out.push({
      id: g.id,
      name: resetName(label, clears),
      label,
      left: g.paused ? 0 : left,
      total: Number.isInteger(g.resets_total) && g.resets_total > 0 ? g.resets_total : left,
      endsAt: seconds(g.ends_at),
      clears,
      usableNow: g.usable_now === true,
      givesBackWeekly: g.gives_back_weekly === true,
    });
  }
  return out;
}
