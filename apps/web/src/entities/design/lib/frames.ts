import type { DesignBrief, DesignState } from "@/shared/api";

export const DESIGN_SIZES: { id: string; name: string; size: string }[] = [
  { id: "desktop", name: "Desktop", size: "1440 × 900" },
  { id: "iphone", name: "iPhone", size: "390 × 844" },
];

const sizeName = (id: string) => DESIGN_SIZES.find((s) => s.id === id)?.name ?? id;

export function briefSummary(b: DesignBrief): string {
  const parts: string[] = [];
  if (b.screens.length) parts.push(b.screens.length === 1 ? b.screens[0] : `${b.screens.length} screens`);
  if (b.sizes.length) parts.push(b.sizes.map(sizeName).join(" and "));
  parts.push(b.directions === 1 ? "1 direction" : `${b.directions} directions`);
  return parts.join(" · ");
}

export type SlotState = "ready" | "drafting" | "waiting" | "missing";
export interface Slot {
  name: string;
  label: string;
  state: SlotState;
  round: number | null;
}

export function frameLabel(name: string): string {
  const base = name.replace(/\.html$/, "");
  const m = /^([A-Z])-(desktop|iphone)$/.exec(base);
  return m ? `${m[1]} · ${m[2] === "iphone" ? "iPhone" : "desktop"}` : base;
}

export function designProgress(d: DesignState, running: boolean) {
  const last = d.rounds[d.rounds.length - 1];
  const saved = new Set(last?.frames.map((f) => f.name) ?? []);
  const ready = new Set(running ? (d.ready ?? []) : []);
  const grid: string[] = [];
  if (d.directions && d.sizes?.length) for (const letter of "ABCD".slice(0, d.directions)) for (const size of d.sizes) grid.push(`${letter}-${size}.html`);
  const extra = [...(last?.frames.map((f) => f.name) ?? []), ...ready].filter((n, i, all) => !grid.includes(n) && all.indexOf(n) === i);
  const names = [...grid, ...extra];
  let drafting = false;
  const slots: Slot[] = names.map((name) => {
    if (ready.has(name)) return { name, label: frameLabel(name), state: "ready", round: 0 };
    const round = saved.has(name) ? last!.round : null;
    if (!running) return { name, label: frameLabel(name), state: round ? "ready" : "missing", round };
    const state: SlotState = drafting ? "waiting" : "drafting";
    drafting = true;
    return { name, label: frameLabel(name), state, round };
  });
  const total = grid.length || names.length;
  const done = slots.filter((s) => s.state === "ready" && (grid.length === 0 || grid.includes(s.name))).length;
  const next = slots.find((s) => s.state === "drafting")?.label ?? null;
  return { slots, done, total, next, round: last?.round ?? null };
}
