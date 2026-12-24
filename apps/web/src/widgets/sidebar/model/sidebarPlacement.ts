import { useState } from "react";

export interface Placement {
  pinned?: boolean;
  group?: string | null;
}

const PLACEMENT_KEY = "yard.sidebar.placement";

export function useSidebarPlacement() {
  const [placements, setPlacements] = useState<Record<string, Placement>>(() => {
    try {
      return JSON.parse(localStorage.getItem(PLACEMENT_KEY) ?? "{}") ?? {};
    } catch {
      return {};
    }
  });

  const place = (keys: string[], update: Placement) => {
    setPlacements((current) => {
      const next = { ...current };
      for (const key of keys) {
        const placement = { ...next[key], ...update };
        if (placement.pinned || placement.group) next[key] = placement;
        else delete next[key];
      }
      try {
        localStorage.setItem(PLACEMENT_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return { placements, place };
}
