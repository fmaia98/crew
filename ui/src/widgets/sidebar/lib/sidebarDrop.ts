import { cleanGroupName } from "@/entities/session";
import type { SessionMeta } from "@/shared/api";

export type DropTarget = { kind: "group"; name: string } | { kind: "ungrouped" } | { kind: "pinned" };

export interface SidebarUpdate {
  pinned?: boolean;
  group?: string | null;
}

export function dropUpdate(s: SessionMeta, target: DropTarget): SidebarUpdate | null {
  if (s.archived) return null;
  const update: SidebarUpdate = {};
  if (target.kind === "pinned") {
    if (s.pinned) return null;
    update.pinned = true;
  } else {
    const group = target.kind === "group" ? cleanGroupName(target.name) : null;
    if (target.kind === "group" && !group) return null;
    if ((s.group ?? null) !== group) update.group = group;
    if (s.pinned) update.pinned = false;
  }
  return Object.keys(update).length ? update : null;
}
