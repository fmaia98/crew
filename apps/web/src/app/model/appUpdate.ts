import { useEffect, useState } from "react";

export type AppUpdate = { version: string; ready: boolean };

export function readAppUpdate(value: unknown): AppUpdate | null {
  if (!value || typeof value !== "object") return null;
  const { version, ready } = value as { version?: unknown; ready?: unknown };
  if (typeof version !== "string" || version.length > 40 || !/^\d+\.\d+\.\d+/.test(version)) return null;
  return { version, ready: ready === true };
}

export function updateKey(update: AppUpdate): string {
  return `${update.version}${update.ready ? ":ready" : ""}`;
}

export type UpdateAction = "notes" | "restart";

export function sendUpdateAction(action: UpdateAction, w: any = window): boolean {
  const emit = w.__TAURI__?.event?.emit;
  if (typeof emit !== "function") return false;
  Promise.resolve(emit("crew:update-action", action)).catch(() => {});
  return true;
}

const DISMISSED = "yard.updateDismissed";

export function useAppUpdate(): { update: AppUpdate | null; dismiss: () => void } {
  const [update, setUpdate] = useState(() => readAppUpdate((window as any).__CREW_UPDATE__));
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const heard = (e: Event) => setUpdate(readAppUpdate((e as CustomEvent).detail));
    window.addEventListener("crew:update", heard);
    setUpdate(readAppUpdate((window as any).__CREW_UPDATE__));
    return () => window.removeEventListener("crew:update", heard);
  }, []);
  const dismiss = () => {
    if (!update) return;
    const key = updateKey(update);
    try {
      localStorage.setItem(DISMISSED, key);
    } catch {}
    setDismissed(key);
  };
  return { update: update && updateKey(update) !== dismissed ? update : null, dismiss };
}
