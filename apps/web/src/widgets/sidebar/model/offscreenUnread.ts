import { type RefObject, useCallback, useEffect, useState } from "react";

export const UNREAD_ROW = ".session-row.unread";

export interface Span {
  top: number;
  bottom: number;
}

export function offscreen(view: Span, rows: Span[]): { above: number | null; below: number | null } {
  let above: number | null = null;
  let below: number | null = null;
  rows.forEach((r, i) => {
    const middle = (r.top + r.bottom) / 2;
    if (middle < view.top) {
      if (above === null || r.bottom > rows[above].bottom) above = i;
    } else if (middle > view.bottom) {
      if (below === null || r.top < rows[below].top) below = i;
    }
  });
  return { above, below };
}

export function useOffscreenUnread(list: RefObject<HTMLElement | null>) {
  const [edges, setEdges] = useState<{ above: boolean; below: boolean }>({ above: false, below: false });
  const rows = useCallback(() => [...(list.current?.querySelectorAll<HTMLElement>(UNREAD_ROW) ?? [])].filter((el) => el.offsetParent !== null), [list]);
  const measure = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const found = offscreen(
      { top: box.top, bottom: box.bottom },
      rows().map((r) => r.getBoundingClientRect()),
    );
    const next = { above: found.above !== null, below: found.below !== null };
    setEdges((old) => (old.above === next.above && old.below === next.below ? old : next));
  }, [list, rows]);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    soon();
    el.addEventListener("scroll", soon, { passive: true });
    const resize = new ResizeObserver(soon);
    resize.observe(el);
    const changes = new MutationObserver(soon);
    changes.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden"] });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", soon);
      resize.disconnect();
      changes.disconnect();
    };
  }, [list, measure]);
  const jump = useCallback(
    (to: "above" | "below") => {
      const el = list.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const all = rows();
      const i = offscreen(
        { top: box.top, bottom: box.bottom },
        all.map((r) => r.getBoundingClientRect()),
      )[to];
      if (i !== null) all[i].scrollIntoView({ block: "center", behavior: "smooth" });
    },
    [list, rows],
  );
  return { ...edges, jump };
}
