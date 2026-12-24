import { type PointerEvent as ReactPointerEvent, useState } from "react";

export function Resizer(props: {
  width: number;
  min: number;
  max: number;
  initial: number;
  dir: 1 | -1;
  cssVar: string;
  label: string;
  onWidth(w: number): void;
}) {
  const { width, min, max, dir, onWidth } = props;
  const clamp = (w: number) => Math.min(Math.max(w, min), Math.max(min, max));
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
    let w = startW;
    const move = (ev: PointerEvent) => {
      w = clamp(startW + dir * (ev.clientX - startX));
      el.parentElement?.style.setProperty(props.cssVar, `${w}px`);
    };
    const up = () => {
      onWidth(w);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setDragging(false);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  return (
    <div
      className={`resizer resizer-${dir === 1 ? "right" : "left"} ${dragging ? "dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onDoubleClick={() => onWidth(props.initial)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === "ArrowLeft") onWidth(clamp(width - dir * step));
        else if (e.key === "ArrowRight") onWidth(clamp(width + dir * step));
        else return;
        e.preventDefault();
      }}
    />
  );
}
