import type { Item, SessionMeta, ToolItem } from "@/shared/api";

export type WorkItem = Extract<Item, { kind: "tool" | "reasoning" }>;
export type ActivityItem = WorkItem | Extract<Item, { kind: "diff" }>;

export type Row =
  | { type: "item"; key: string; item: Item }
  | { type: "artifacts"; key: string; entries: Extract<Item, { kind: "artifact" }>[] }
  | { type: "work"; key: string; entries: WorkItem[]; live: boolean }
  | { type: "activity"; key: string; entries: ActivityItem[]; failed: boolean; live?: boolean; ms?: number | null }
  | { type: "fold"; key: string; rows: Row[]; ms: number | null; status: string; summary: string; steps: number; inline?: boolean }
  | { type: "widget"; key: string; tool: ToolItem }
  | { type: "stopped"; key: string; ms: number | null };

const isWork = (it: Item): it is WorkItem => it.kind === "tool" || it.kind === "reasoning";
const isActivity = (it: Item): it is ActivityItem => isWork(it) || it.kind === "diff";
const failedTool = (it: ToolItem): boolean => it.state === "failed" || !!it.steps?.some(failedTool);

const goingOn = (it: Item) => it.kind === "tool" && !!it.agent && it.state === "running";

function nest(items: Item[]): Item[] {
  if (!items.some((it) => it.kind === "tool" && it.parent)) return items;
  const copies = new Map<string, ToolItem>();
  for (const it of items) if (it.kind === "tool") copies.set(it.itemId, { ...it, steps: undefined });
  const top: Item[] = [];
  for (const it of items) {
    if (it.kind !== "tool") {
      top.push(it);
      continue;
    }
    const copy = copies.get(it.itemId)!;
    const parent = it.parent && it.parent !== it.itemId ? copies.get(it.parent) : undefined;
    if (parent) (parent.steps ??= []).push(copy);
    else top.push(copy);
  }
  return top;
}

export function sessionSubagents(items: Item[]): ToolItem[] {
  return nest(items).filter((it): it is ToolItem => it.kind === "tool" && !!it.agent);
}

const widgetRow = (t: ToolItem): Row => ({ type: "widget", key: `widget-${t.key}`, tool: t });

function group(items: Item[], liveTail: boolean): Row[] {
  const rows: Row[] = [];
  for (const it of items) {
    if (it.kind === "turn") continue;
    const last = rows[rows.length - 1];
    if (it.kind === "artifact") {
      if (last?.type === "artifacts") last.entries.push(it);
      else rows.push({ type: "artifacts", key: it.key, entries: [it] });
    } else if (isWork(it)) {
      if (last?.type === "work" && !goingOn(it) && !last.entries.some(goingOn)) last.entries.push(it);
      else rows.push({ type: "work", key: it.key, entries: [it], live: false });
      if (it.kind === "tool" && it.app) rows.push(widgetRow(it));
    } else {
      rows.push({ type: "item", key: it.key, item: it });
    }
  }
  const last = rows[rows.length - 1];
  if (liveTail && last?.type === "work") last.live = true;
  return rows;
}

export function layout(items: Item[], running: boolean, mate = false): Row[] {
  const rows: Row[] = [];
  const turns: Item[][] = [[]];
  for (const it of items) {
    if (it.kind === "user") turns.push([it]);
    else turns[turns.length - 1].push(it);
  }
  let lastMarker: Extract<Item, { kind: "turn" }> | undefined;
  const isCard = (it: Item) => it.kind === "connector" || it.kind === "design";
  turns.forEach((all, n) => {
    lay(
      all.filter((it) => !isCard(it)),
      n,
    );
    for (const it of all) if (isCard(it)) rows.push({ type: "item", key: it.key, item: it });
  });
  return rows;

  function lay(turn: Item[], n: number) {
    const head = turn[0]?.kind === "user" ? turn[0] : null;
    if (head) rows.push({ type: "item", key: head.key, item: head });
    const body = nest(head ? turn.slice(1) : turn);
    const live = running && n === turns.length - 1;
    const own = body.find((it): it is Extract<Item, { kind: "turn" }> => it.kind === "turn");
    if (own) lastMarker = own;
    const steered = head?.kind === "user" && head.steered;
    const marker = own ?? (steered ? lastMarker : undefined);
    const nextHead = turns[n + 1]?.[0];
    const cut = nextHead?.kind === "user" && nextHead.steered ? nextHead.at : undefined;
    const from = own?.start ?? (steered && head?.kind === "user" ? head.at : undefined);
    const to = cut ?? marker?.end;
    const ms = from != null && to != null ? to - from - waited(turn, from, to) : null;
    const stoppedMark = (): Row[] =>
      !live && marker && cut === undefined && marker.status === "interrupted" ? [{ type: "stopped", key: `stopped-${marker.key}`, ms }] : [];
    if (mate) {
      const activity = body.filter(isActivity);
      const visible = body.filter((it) => !isActivity(it) || (it.kind === "tool" && it.app));
      rows.push(...group(visible, false).filter((row) => row.type !== "work"), ...stoppedMark());
      const first = activity[0];
      if (first)
        rows.push({
          type: "activity",
          key: `activity-${first.key}`,
          entries: activity,
          failed: activity.some((it) => it.kind === "tool" && failedTool(it)),
          live,
          ms,
        });
      return;
    }
    if (live || !body.some(isWork)) {
      rows.push(...group(body, live), ...stoppedMark());
      return;
    }
    let answer = -1;
    for (let i = body.length - 1; i >= 0; i--) {
      if (body[i].kind === "assistant") {
        answer = i;
        break;
      }
    }
    const folded = (answer < 0 ? body : body.slice(0, answer)).filter((it) => it.kind !== "error" && it.kind !== "artifact" && !goingOn(it));
    const earlyArtifacts = body.filter((it, i) => it.kind === "artifact" && (answer < 0 || i < answer));
    const shown = body.filter((it, i) => (answer >= 0 && i >= answer) || (it.kind === "error" && !folded.includes(it)) || goingOn(it));
    const work = folded.filter(isWork);
    if (!work.length) {
      rows.push(...group(body, false), ...stoppedMark());
      return;
    }
    if (folded.some((it) => it.kind === "assistant")) {
      rows.push({
        type: "fold",
        key: `fold-${folded[0]?.key ?? body[0].key}`,
        rows: [],
        ms,
        status: marker?.status ?? "completed",
        summary: summarize(work),
        steps: work.length,
        inline: true,
      });
      rows.push(...group(body, false));
      return;
    }
    rows.push({
      type: "fold",
      key: `fold-${folded[0]?.key ?? body[0].key}`,
      rows: group(folded, false).filter((r) => r.type !== "widget"),
      ms,
      status: marker?.status ?? "completed",
      summary: summarize(work),
      steps: work.length,
    });
    for (const t of work) if (t.kind === "tool" && t.app) rows.push(widgetRow(t));
    rows.push(...group([...shown, ...earlyArtifacts], false));
  }
}

function waited(items: Item[], from: number, to: number): number {
  const spans: [number, number][] = [];
  for (const it of items) {
    if (it.kind !== "approval" || it.askedAt == null) continue;
    const start = Math.max(it.askedAt, from);
    const end = Math.min(it.answeredAt ?? to, to);
    if (end > start) spans.push([start, end]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let ms = 0;
  let reached = -Infinity;
  for (const [start, end] of spans) {
    if (end <= reached) continue;
    ms += end - Math.max(start, reached);
    reached = end;
  }
  return ms;
}

const PLURAL: Record<string, [string, string, string]> = {
  read: ["Read", "file", "files"],
  edit: ["Edited", "file", "files"],
  command: ["Ran", "command", "commands"],
  search: ["Searched", "time", "times"],
  context: ["Read", "host snapshot", "host snapshots"],
  subagent: ["Ran", "subagent", "subagents"],
};

export const didNotRun = (e: WorkItem) => e.kind === "tool" && e.state !== "ok" && (e.asked === "denied" || e.asked === "unanswered");

const SKIPPED: Record<string, [string, string, string]> = {
  read: ["file", "files", "not read"],
  edit: ["file", "files", "not edited"],
  command: ["command", "commands", "not run"],
  search: ["search", "searches", "not run"],
  context: ["host snapshot", "host snapshots", "not read"],
};

export function stepCommand(entry: ToolItem): string | null {
  return entry.toolKind === "command" && entry.detail.trim() ? entry.detail : null;
}

export type StepCategory = "command" | "read" | "edit" | "search" | "board" | "context" | "subagent" | "thought" | "other";

export function stepCategory(entry: WorkItem): StepCategory {
  if (entry.kind === "reasoning") return "thought";
  if (entry.agent || entry.steps?.length) return "subagent";
  if (
    entry.toolKind === "command" ||
    entry.toolKind === "read" ||
    entry.toolKind === "edit" ||
    entry.toolKind === "search" ||
    entry.toolKind === "board" ||
    entry.toolKind === "context"
  ) {
    return entry.toolKind;
  }
  return "other";
}

export function stepCountLabel(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? "1 step" : `${count} steps`;
}

export function activeToolVerb(entry: ToolItem): string {
  if (entry.asked === "waiting") return "Waiting for approval";
  if (entry.agent) return "Running subagent";
  switch (entry.toolKind) {
    case "command":
      return "Running";
    case "read":
      return "Reading";
    case "edit":
      return "Editing";
    case "search":
      return "Searching";
    case "board":
      return "Updating board";
    case "context":
      return "Reading host snapshot";
    default:
      return toolLabel(entry) || "Working";
  }
}

export interface LiveStatus {
  key: string;
  label: string;
  detail?: string;
  category: StepCategory;
  waiting: boolean;
}

export function liveStatus(entries: ActivityItem[]): LiveStatus {
  const work = entries.filter((e): e is WorkItem => e.kind === "tool" || e.kind === "reasoning");
  if (!work.length) {
    return { key: "init", label: "Thinking…", category: "thought", waiting: false };
  }
  for (let i = work.length - 1; i >= 0; i--) {
    const e = work[i];
    if (e.kind === "tool" && e.asked === "waiting") {
      return {
        key: `${e.key}-wait`,
        label: "Waiting for approval",
        detail: e.detail || undefined,
        category: stepCategory(e),
        waiting: true,
      };
    }
  }
  const active =
    [...work].reverse().find((e) => (e.kind === "tool" && e.state === "running") || (e.kind === "reasoning" && e.streaming)) ?? work[work.length - 1];
  if (active.kind === "reasoning") {
    if (active.streaming) {
      const line = thoughtLine(active.text);
      return {
        key: `${active.key}-think`,
        label: line ? `Thinking · ${line}` : "Thinking…",
        category: "thought",
        waiting: false,
      };
    }
    return { key: `${active.key}-next`, label: "Putting it together…", category: "thought", waiting: false };
  }
  if (active.state === "running") {
    if (active.agent) {
      const nested = active.steps?.[active.steps.length - 1];
      const subDetail =
        nested && nested.state === "running" && nested.detail ? `${active.detail ? `${active.detail} · ` : ""}${nested.detail}` : active.detail || undefined;
      return {
        key: nested ? `${active.key}-${nested.key}` : active.key,
        label: "Running subagent",
        detail: subDetail,
        category: "subagent",
        waiting: false,
      };
    }
    return {
      key: active.key,
      label: activeToolVerb(active),
      detail: active.detail || undefined,
      category: stepCategory(active),
      waiting: false,
    };
  }
  return { key: `${active.key}-done`, label: "Putting it together…", category: "thought", waiting: false };
}

export function summaryNamesSteps(summary: string): boolean {
  return /\b\d+\s+(?:other\s+)?steps?\b/i.test(summary);
}

export function toolLabel(entry: ToolItem): string {
  const verbs =
    entry.title === "Ran" ? ["Waiting to run", "Did not run", "Running"] : entry.title === "Edited" ? ["Waiting to edit", "Did not edit", "Editing"] : null;
  if (!verbs) return entry.title;
  if (entry.asked === "waiting") return verbs[0];
  if (didNotRun(entry)) return verbs[1];
  return entry.state === "running" ? verbs[2] : entry.title;
}

export function summarize(entries: WorkItem[]): string {
  const calls = entries.filter((entry): entry is ToolItem => entry.kind === "tool");
  const [call] = calls;
  if (calls.length === 1 && call.toolKind === "board" && call.state === "ok") {
    const separator = call.title === "Drew" ? " " : " · ";
    return call.detail ? call.title + separator + call.detail : call.title;
  }
  const ran = entries.filter((e) => !didNotRun(e));
  const counts = new Map<string, number>();
  for (const e of ran) {
    const kind = e.kind === "reasoning" ? "think" : e.agent ? "subagent" : PLURAL[e.toolKind] ? e.toolKind : "other";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts.entries()]
    .filter(([kind]) => kind !== "think")
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([kind, n]) => {
      if (kind === "other") return `${n} other ${n === 1 ? "step" : "steps"}`;
      const [verb, one, many] = PLURAL[kind];
      return `${verb.toLowerCase()} ${n} ${n === 1 ? one : many}`;
    });
  const failed = ran.filter((e) => e.kind === "tool" && e.state === "failed").length;
  const skipped = entries.filter(didNotRun) as ToolItem[];
  const kinds = new Set(skipped.map((e) => e.toolKind));
  const [one, many, not] = (kinds.size === 1 && SKIPPED[skipped[0]?.toolKind]) || ["step", "steps", "not run"];
  const notRun = skipped.length ? `${skipped.length} ${skipped.length === 1 ? one : many} ${not}` : "";
  if (!parts.length && !notRun) return counts.has("think") ? "Thought" : "";
  const text = parts.join(", ");
  const head = text ? text[0].toUpperCase() + text.slice(1) + (failed ? ` · ${failed} failed` : "") : "";
  return [head, notRun].filter(Boolean).join(" · ");
}

export function thoughtLine(text: string): string {
  const t = text.trim();
  const heading = /^\*\*(.+?)\*\*/.exec(t);
  if (heading) return heading[1].trim();
  const plain = t.replace(/[*_`#>]/g, "").replace(/\s+/g, " ");
  const sentence = /^(.{1,140}?[.!?])(\s|$)/.exec(plain);
  const line = sentence ? sentence[1] : plain;
  return line.length > 140 ? `${line.slice(0, 137)}…` : line;
}

export function stillPinned(pinned: boolean, before: number, after: number, gap: number): boolean {
  if (gap < 80) return true;
  return after < before ? false : pinned;
}

export function handoffLinks(items: Item[], meta: SessionMeta, sessions: Record<string, SessionMeta>): Record<string, string> {
  const children = Object.values(sessions)
    .filter((s) => s.parent === meta.id)
    .sort((a, b) => a.createdAt - b.createdAt);
  const parent = meta.parent && sessions[meta.parent] ? meta.parent : null;
  const links: Record<string, string> = {};
  let next = 0;
  for (const it of items) {
    if (it.kind !== "note") continue;
    if (it.text.startsWith("Handed off to ")) {
      const child = it.session ? sessions[it.session] : children[next];
      next++;
      if (child) links[it.key] = child.id;
    } else if (it.text.startsWith("Handed off from ")) {
      const source = it.session ? (sessions[it.session] ? it.session : null) : parent;
      if (source) links[it.key] = source;
    }
  }
  return links;
}
