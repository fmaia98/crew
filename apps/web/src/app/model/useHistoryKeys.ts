import { useEffect } from "react";
import { historyShortcut } from "@/widgets/navigation-palette";

export function useHistoryKeys(navigation: { back: boolean; forward: boolean }) {
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const terminal = e.target instanceof Element && !!e.target.closest(".xterm");
      const way = historyShortcut(e, /Mac|iPhone|iPad/.test(navigator.platform), terminal);
      if (!way) return;
      e.preventDefault();
      if (way === "back" && navigation.back) history.back();
      if (way === "forward" && navigation.forward) history.forward();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [navigation.back, navigation.forward]);
}
