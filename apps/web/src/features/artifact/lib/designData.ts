import { frameLabel } from "@/entities/design";
import type { DesignPick } from "@/shared/api";

export interface DesignComment {
  id: string;
  round: number;
  frame: string;
  x: number;
  y: number;
  text: string;
  sent?: boolean;
}

export interface DesignRound {
  round: number;
  at: number | null;
  frames: string[];
}

export interface DesignData {
  url: string | null;
  directions: string[];
  sizes: string[];
  rounds: DesignRound[];
  comments: DesignComment[];
  picked: DesignPick | null;
}

const FRAME = /^[\w.-]{1,120}\.html$/;
const LETTERS = "ABCD";

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const fraction = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

function designUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname === "claude.ai" ? url.href : null;
  } catch {
    return null;
  }
}

function comment(v: unknown): DesignComment | null {
  const c = record(v);
  const x = fraction(c.x);
  const y = fraction(c.y);
  if (typeof c.id !== "string" || typeof c.round !== "number" || typeof c.frame !== "string" || !FRAME.test(c.frame)) return null;
  if (x === null || y === null || typeof c.text !== "string") return null;
  return { id: c.id, round: c.round, frame: c.frame, x, y, text: c.text, ...(c.sent === true ? { sent: true } : {}) };
}

export function designData(raw: unknown): DesignData {
  const d = record(raw);
  const rounds: DesignRound[] = list(d.rounds).flatMap((v) => {
    const r = record(v);
    if (typeof r.round !== "number") return [];
    const frames = list(r.frames).filter((f): f is string => typeof f === "string" && FRAME.test(f));
    return [{ round: r.round, at: typeof r.at === "number" ? r.at : null, frames }];
  });
  const count = typeof d.directions === "number" ? Math.min(LETTERS.length, Math.max(0, Math.floor(d.directions))) : 0;
  const seen = rounds.flatMap((r) => r.frames.map((f) => /^([A-D])-/.exec(f)?.[1])).filter((l): l is string => !!l);
  const directions = [...new Set([...LETTERS.slice(0, count), ...seen])].sort();
  const sizes = list(d.sizes).filter((s): s is string => typeof s === "string");
  const comments = list(d.comments)
    .map(comment)
    .filter((c): c is DesignComment => !!c);
  const p = record(d.picked);
  const picked: DesignPick | null =
    typeof p.direction === "string" &&
    /^[A-D]$/.test(p.direction) &&
    typeof p.round === "number" &&
    (p.status === "writing" || p.status === "done" || p.status === "failed")
      ? { direction: p.direction, round: p.round, status: p.status }
      : null;
  return { url: designUrl(d.url), directions, sizes, rounds, comments, picked };
}

export function pinsOn(comments: DesignComment[], round: number, frame: string) {
  return comments.filter((c) => c.round === round && c.frame === frame).map((c, i) => ({ ...c, n: i + 1 }));
}

export function commentChange(c: DesignComment): string {
  return `Comment on ${frameLabel(c.frame)} (R${c.round}): ${c.text}`;
}

const percent = (f: number) => Math.round(f * 100);

export function revisionMessage(text: string, comments: DesignComment[], round: number): string {
  const pins = comments.filter((c) => c.round === round && !c.sent);
  const lines = [`Revision request for round ${round}:`];
  if (text.trim()) lines.push("", text.trim());
  if (pins.length) {
    lines.push("", `Comments on round ${round}:`);
    pins.forEach((c, i) => lines.push(`${i + 1}. ${frameLabel(c.frame)}, at ${percent(c.x)}% across and ${percent(c.y)}% down: ${c.text}`));
  }
  lines.push("", "Make the next round from this; keep what was not mentioned.");
  return lines.join("\n");
}

export const SIZE: Record<string, { w: number; h: number }> = { desktop: { w: 1440, h: 900 }, iphone: { w: 390, h: 844 } };
export const sizeOf = (frame: string) => (frame.includes("iphone") ? "iphone" : "desktop");
