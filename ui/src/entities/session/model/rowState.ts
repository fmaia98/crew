import { useEffect, useRef, useState } from "react";
import type { SessionMeta } from "@/shared/api";

export type RowState = "working" | "approval" | "connector" | "unread" | "answered" | "failed" | "queued" | "idle" | "offline";

export const ROW_LABEL: Record<RowState, string> = {
  working: "Running",
  approval: "Needs approval",
  connector: "Needs connector",
  answered: "Answered",
  unread: "Unread",
  failed: "Failed",
  queued: "Queued",
  idle: "Idle",
  offline: "Offline",
};

export function rowState(s: SessionMeta, seen: number, online: boolean, unread = false): RowState {
  if (!online) return "offline";
  if (s.status === "running") return "working";
  if (s.status === "needs_approval") return "approval";
  if (s.status === "queued") return "queued";
  if (s.background?.length) return "working";
  if (s.needsConnector?.some((c) => !c.outcome)) return "connector";
  if (unread) return "unread";
  if (s.status === "error") return "failed";
  if (s.turnEndedAt !== undefined && s.turnEndedAt !== null && s.turnEndedAt > seen) {
    if (s.lastTurn === "completed") return "answered";
    if (s.lastTurn === "failed") return "failed";
  }
  return "idle";
}

export type Seen = Record<string, number>;

export function markSeen(seen: Seen, s: SessionMeta, ids: Set<string>): Seen {
  const end = s.turnEndedAt ?? 0;
  if ((seen[s.id] ?? 0) >= end) return seen;
  const next: Seen = {};
  for (const [id, at] of Object.entries(seen)) if (ids.has(id)) next[id] = at;
  next[s.id] = end;
  return next;
}

const KEY = "yard.seen";
const SINCE = "yard.seen.since";

function load(): { seen: Seen; since: number } {
  let since = Number(localStorage.getItem(SINCE));
  if (!since) {
    since = Date.now();
    localStorage.setItem(SINCE, String(since));
  }
  try {
    const seen = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { seen: seen && typeof seen === "object" ? seen : {}, since };
  } catch {
    return { seen: {}, since };
  }
}

const looking = () => document.visibilityState === "visible" && document.hasFocus();

export function useSeen(sessions: Record<string, SessionMeta>, openId: string | null, restoring: string | null = null) {
  const [{ seen, since }, set] = useState(load);
  const open = openId ? sessions[openId] : undefined;
  const visiting = openId ?? restoring;
  const previous = useRef(visiting);
  const [front, setFront] = useState(looking);
  const save = (next: Seen) => {
    localStorage.setItem(KEY, JSON.stringify(next));
    set({ seen: next, since });
  };
  const read = (id: string) => {
    const session = sessions[id];
    if (session) save(markSeen(seen, session, new Set(Object.keys(sessions))));
  };
  const unread = (id: string) => {
    const next: Seen = {};
    for (const [key, at] of Object.entries(seen)) if (sessions[key]) next[key] = at;
    next[id] = -1;
    save(next);
  };
  useEffect(() => {
    const update = () => setFront(looking());
    const synced = (e: StorageEvent) => (e.key === KEY || e.key === null) && set(load());
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("storage", synced);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("storage", synced);
    };
  }, []);
  useEffect(() => {
    const changed = previous.current !== visiting;
    previous.current = visiting;
    if (!open || !front) return;
    if (seen[open.id] === -1 && !changed) return;
    const next = markSeen(seen, open, new Set(Object.keys(sessions)));
    if (next !== seen) save(next);
  }, [visiting, openId, open?.turnEndedAt, front]);
  return {
    seenAt: (id: string) => Math.max(seen[id] ?? 0, since),
    isUnread: (id: string) => seen[id] === -1,
    markUnread: unread,
    markRead: read,
  };
}
