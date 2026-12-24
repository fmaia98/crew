import { useSyncExternalStore } from "react";

export const HIDDEN_HOSTS_KEY = "yard.sidebar.hiddenHosts";

export function readHidden(raw: string | null): string[] {
  try {
    const list = JSON.parse(raw ?? "[]");
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export const shownHosts = (all: string[], hidden: readonly string[]): string[] => all.filter((id) => !hidden.includes(id));

export function withHostShown(hidden: readonly string[], id: string, show: boolean): string[] {
  const rest = hidden.filter((h) => h !== id);
  return show ? rest : [...rest, id];
}

const listeners = new Set<() => void>();
let cache: { raw: string | null; list: string[] } | null = null;

function snapshot(): string[] {
  const raw = localStorage.getItem(HIDDEN_HOSTS_KEY);
  if (!cache || cache.raw !== raw) cache = { raw, list: readHidden(raw) };
  return cache.list;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === HIDDEN_HOSTS_KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

export function setHostShown(id: string, show: boolean) {
  localStorage.setItem(HIDDEN_HOSTS_KEY, JSON.stringify(withHostShown(snapshot(), id, show)));
  for (const fn of listeners) fn();
}

export const useHiddenHosts = (): string[] => useSyncExternalStore(subscribe, snapshot);
