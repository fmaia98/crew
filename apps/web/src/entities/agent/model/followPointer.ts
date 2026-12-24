import { type RefObject, useEffect } from "react";

const NEAR_PX = 260;
const followers = new Set<HTMLElement>();
let pointer: { x: number; y: number } | null = null;
let frame = 0;
function follow() {
  frame = 0;
  for (const el of followers) {
    const r = el.getBoundingClientRect();
    const dx = pointer ? pointer.x - (r.left + r.width / 2) : 0;
    const dy = pointer ? pointer.y - (r.top + r.height / 2) : 0;
    const d = Math.hypot(dx, dy);
    const near = !!pointer && d < NEAR_PX;
    el.classList.toggle("is-following", near);
    if (!near) continue;
    const k = Math.min(1, d / r.width) / (d || 1);
    el.style.setProperty("--look-x", (dx * k).toFixed(2));
    el.style.setProperty("--look-y", (dy * k).toFixed(2));
  }
}
const schedule = () => {
  if (!frame) frame = requestAnimationFrame(follow);
};
const onPointer = (e: PointerEvent) => {
  pointer = { x: e.clientX, y: e.clientY };
  schedule();
};
const onLeave = () => {
  pointer = null;
  schedule();
};
export function useFollowPointer(ref: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!followers.size) {
      window.addEventListener("pointermove", onPointer, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
    }
    followers.add(el);
    return () => {
      followers.delete(el);
      el.classList.remove("is-following");
      if (!followers.size) {
        window.removeEventListener("pointermove", onPointer);
        document.documentElement.removeEventListener("pointerleave", onLeave);
      }
    };
  }, [ref, on]);
}
