import type { SessionMeta } from "@/shared/api";

export const GROUP_NAME_MAX = 60;
export const cleanGroupName = (name: string) => name.trim().slice(0, GROUP_NAME_MAX);

export interface SidebarLayout {
  pinned: SessionMeta[];
  ungrouped: SessionMeta[];
  groups: { name: string; sessions: SessionMeta[] }[];
  archived: SessionMeta[];
}

export function sidebarLayout(sessions: SessionMeta[]): SidebarLayout {
  const byCreated = [...sessions].sort((a, b) => b.createdAt - a.createdAt);
  const live = byCreated.filter((s) => !s.archived);
  const named = new Map<string, SessionMeta[]>();
  for (const s of live) {
    if (s.pinned || !s.group) continue;
    named.set(s.group, [...(named.get(s.group) ?? []), s]);
  }
  const groups = [...named.entries()]
    .map(([name, list]) => ({ name, sessions: list.sort((a, b) => b.updatedAt - a.updatedAt) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || (a.name < b.name ? -1 : 1));
  return {
    pinned: live.filter((s) => s.pinned),
    ungrouped: live.filter((s) => !s.pinned && !s.group),
    groups,
    archived: byCreated.filter((s) => s.archived),
  };
}
