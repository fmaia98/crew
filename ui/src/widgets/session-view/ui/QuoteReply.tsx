import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { quoteInComposer } from "@/entities/draft";
import { Icon, REPLY } from "@/shared/ui";

export function QuoteReply({ sessionId }: { sessionId: string }) {
  const [at, setAt] = useState<{ left: number; top: number; below: boolean; text: string; range: Range } | null>(null);
  useEffect(() => {
    const answerOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest("[data-quotable]") ?? null;
    const update = () => {
      const sel = document.getSelection();
      const box = sel && !sel.isCollapsed && sel.rangeCount > 0 ? answerOf(sel.anchorNode) : null;
      const text = sel?.toString() ?? "";
      if (!box || box !== answerOf(sel!.focusNode) || !text.trim()) return setAt(null);
      const r = sel!.getRangeAt(0).getBoundingClientRect();
      const below = r.top < 48 || window.matchMedia("(hover: none)").matches;
      setAt({
        left: Math.min(Math.max(r.left + r.width / 2, 48), window.innerWidth - 48),
        top: below ? r.bottom : r.top,
        below,
        text,
        range: sel!.getRangeAt(0).cloneRange(),
      });
    };
    document.addEventListener("selectionchange", update);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, []);
  if (!at) return null;
  return createPortal(
    <button
      type="button"
      className={`btn quote-reply${at.below ? " below" : ""}`}
      style={{ left: at.left, top: at.top }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        quoteInComposer(sessionId, at.text, at.range);
        document.getSelection()?.removeAllRanges();
        setAt(null);
      }}
    >
      <Icon d={REPLY} />
      Comment
    </button>,
    document.body,
  );
}
