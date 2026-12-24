import type { ProcRow } from "@/shared/api";

export function procTree(rows: ProcRow[]): { row: ProcRow; depth: number }[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const kids = new Map<number, ProcRow[]>();
  const roots: ProcRow[] = [];
  for (const r of rows) {
    if (r.ppid !== r.pid && byPid.has(r.ppid)) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r]);
    else roots.push(r);
  }
  const out: { row: ProcRow; depth: number }[] = [];
  const seen = new Set<number>();
  const walk = (r: ProcRow, depth: number) => {
    if (seen.has(r.pid)) return;
    seen.add(r.pid);
    out.push({ row: r, depth });
    for (const k of (kids.get(r.pid) ?? []).sort((a, b) => a.pid - b.pid)) walk(k, depth + 1);
  };
  for (const r of roots.sort((a, b) => a.pid - b.pid)) walk(r, 0);
  for (const r of rows) walk(r, 0);
  return out;
}

export function shortCommand(cmd: string, max = 80): string {
  const text = cmd
    .trim()
    .split(/\s+/)
    .map((word) => {
      const segments = word.split("/");
      return word.startsWith("/") && segments.length > 3 && word.length > 24 ? segments[segments.length - 1] || word : word;
    })
    .join(" ");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const MB = 1024 ** 2;

export function memText(bytes: number): string {
  if (bytes >= 1024 * MB) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.round(bytes / MB)} MB`;
}

export function procSummary(rows: ProcRow[]): string {
  if (!rows.length) return "No processes";
  const cpu = rows.reduce((sum, r) => sum + r.cpu, 0);
  const mem = rows.reduce((sum, r) => sum + r.memBytes, 0);
  return `${rows.length} ${rows.length === 1 ? "process" : "processes"} · ${Math.round(cpu)}% CPU · ${memText(mem)}`;
}

export type KillSignal = "term" | "kill";

export type KillState = { signal: KillSignal; tree: boolean; start?: number } & (
  | { phase: "sending" }
  | { phase: "done"; result: "killed" | "running" | "refused" | "failed"; reason?: string }
);

export interface RowActions {
  stop: boolean;
  withChildren: boolean;
  force: boolean;
  forceTree: boolean;
  note?: { text: string; bad?: boolean };
}

export const ENGINE_HINT = "The session's agent. Use Stop or Delete to end it.";

export function rowActions(row: ProcRow, rows: ProcRow[], kill?: KillState): RowActions {
  const none: RowActions = { stop: false, withChildren: false, force: false, forceTree: false };
  if (row.engine) return none;
  const k = kill && (kill.start === undefined || row.start === undefined || kill.start === row.start) ? kill : undefined;
  const children = rows.some((r) => r.ppid === row.pid && r.pid !== row.pid);
  const idle: RowActions = { ...none, stop: true, withChildren: children };
  if (!k) return idle;
  if (k.phase === "sending") return { ...none, note: { text: k.signal === "kill" ? "Force killing…" : "Stopping…" } };
  switch (k.result) {
    case "killed":
      return { ...none, note: { text: k.tree ? "Stopped with its children." : "Stopped." } };
    case "running":
      return { ...none, force: true, forceTree: k.tree, note: { text: `Still running after ${k.signal === "kill" ? "SIGKILL" : "SIGTERM"}.` } };
    case "refused":
      return { ...idle, note: { text: `Not stopped: ${k.reason ?? "refused"}.`, bad: true } };
    case "failed":
      return { ...idle, note: { text: k.reason ?? "Not stopped.", bad: true } };
  }
}

export function pruneKills(kills: Record<number, KillState>, rows: ProcRow[]): Record<number, KillState> {
  const listed = new Set(rows.map((r) => r.pid));
  const kept = Object.entries(kills).filter(([pid, k]) => listed.has(Number(pid)) || k.phase === "sending");
  return kept.length === Object.keys(kills).length ? kills : Object.fromEntries(kept);
}

export function procsBlank(rows: ProcRow[] | undefined, online: boolean): string | null {
  if (!online) return "Processes are available when this host reconnects.";
  if (!rows) return "Loading…";
  if (procTree(rows).length === 0) return "Nothing is running for this session.";
  return null;
}
