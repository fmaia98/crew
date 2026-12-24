import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Actions } from "@/entities/yard";
import { type NavigationEntry, navigationShortcut } from "@/widgets/navigation-palette";

export function useOverlays(actions: Actions, hideDrawer: () => void) {
  const [importing, setImporting] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const navigationOrigin = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!navigating && navigationOrigin.current?.isConnected && document.activeElement === document.body)
      navigationOrigin.current.focus({ preventScroll: true });
  }, [navigating]);
  const openNavigation = () => {
    if (!navigating) navigationOrigin.current = document.activeElement as HTMLElement | null;
    hideDrawer();
    setImporting(false);
    setNavigating(true);
  };
  const openImport = () => {
    hideDrawer();
    setNavigating(false);
    setImporting(true);
  };
  const pickNavigation = (entry: NavigationEntry) => {
    setNavigating(false);
    if (entry.action === "import") openImport();
    else if (entry.route) actions.go(entry.route);
  };
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (!navigationShortcut(e, /Mac|iPhone|iPad/.test(navigator.platform))) return;
      e.preventDefault();
      e.stopPropagation();
      if (navigating) setNavigating(false);
      else openNavigation();
    };
    const menu = (e: Event) => {
      hideDrawer();
      switch ((e as CustomEvent).detail) {
        case "navigation":
          openNavigation();
          break;
        case "import":
          openImport();
          break;
        case "settings":
          setNavigating(false);
          setImporting(false);
          actions.go({ page: "settings" });
          break;
      }
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("crew:navigate", menu);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("crew:navigate", menu);
    };
  }, [actions, navigating]);
  return {
    importing,
    navigating,
    openImport,
    openNavigation,
    pickNavigation,
    closeImport: () => setImporting(false),
    closeNavigation: () => setNavigating(false),
  };
}
