import type { DesignState } from "@/shared/api";

export function pickedLabel(d: DesignState): string | null {
  const p = d.picked;
  if (!p) return null;
  if (p.status === "done") return `done · picked ${p.direction}`;
  if (p.status === "writing") return `writing spec for ${p.direction}`;
  return null;
}
