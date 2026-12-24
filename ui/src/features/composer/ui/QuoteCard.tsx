import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CLOSE, Icon } from "@/shared/ui";

export function QuoteCard(props: {
  text: string;
  label?: string;
  removeLabel?: string;
  number?: number;
  note?: string;
  focus?: boolean;
  onFocused?(): void;
  onNote?(note: string): void;
  onShow?(): void;
  onDone?(): void;
  onSend?(): void;
  onRemove(): void;
}) {
  const { text, label, removeLabel = "Remove quote", number, onRemove } = props;
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = body.current;
    if (el && !open) setCut(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  useEffect(() => {
    if (!props.focus) return;
    field.current?.focus();
    props.onFocused?.();
  }, [props.focus]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [props.note]);
  const commented = props.onNote !== undefined;
  return (
    <div className={`quote-card${open ? " open" : ""}${label ? " snippet" : ""}${commented ? " commented" : ""}`}>
      {label && <div className="quote-card-label">{label}</div>}
      {number !== undefined &&
        (props.onShow ? (
          <button
            type="button"
            className="quote-card-number"
            title="Show this part in the answer"
            aria-label={`Show part ${number} in the answer`}
            onClick={props.onShow}
          >
            {number}
          </button>
        ) : (
          <span className="quote-card-number" aria-hidden="true">
            {number}
          </span>
        ))}
      <div ref={body} className="quote-card-text">
        {text}
      </div>
      {(cut || open) && (
        <button type="button" className="btn-text" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
      <button type="button" className="btn-icon" aria-label={removeLabel} title={removeLabel} onClick={onRemove}>
        <Icon d={CLOSE} size={12} />
      </button>
      {commented && (
        <textarea
          ref={field}
          className="quote-card-note"
          rows={1}
          value={props.note}
          placeholder="Comment on this part (optional)"
          aria-label={number !== undefined ? `Comment on part ${number}` : "Comment on this part"}
          onChange={(e) => props.onNote!(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              props.onSend?.();
            } else if ((e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === "Escape") {
              e.preventDefault();
              props.onDone?.();
            }
          }}
        />
      )}
    </div>
  );
}

export function useQuoteMarks(quotes: { range?: Range }[]) {
  useEffect(() => {
    const css = (globalThis as any).CSS;
    const Highlight = (globalThis as any).Highlight;
    if (!css?.highlights || !Highlight) return;
    const ranges = quotes.map((q) => q.range).filter((r): r is Range => !!r && r.startContainer.isConnected);
    if (ranges.length) css.highlights.set("yard-quoted", new Highlight(...ranges));
    else css.highlights.delete("yard-quoted");
    return () => css.highlights.delete("yard-quoted");
  }, [quotes]);
}

export function showQuoted(range: Range) {
  if (!range.startContainer.isConnected) return;
  const el = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
}
