// Shared leaf primitives used by both the Cloudflare-style and TanStack AI
// tool-calling views so there are zero circular imports between them.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Agent, Engine } from "./protocol";
import { duration, type StepCategory } from "./thread";
import { Icon } from "./App";

export const CHEVRON_DOWN = "M6 9l6 6 6-6";
export const CHECK_PATH = "M5 13l4 4L19 7";
export const CROSS_PATH = "M18 6 6 18M6 6l12 12";

const STEP_PATHS: Record<StepCategory, string> = {
  command: "M4 17l6-5-6-5M12 19h8",
  read: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8ZM14 3v5h5",
  edit: "M4 20h4L19 9l-4-4L4 16ZM13.5 6.5l4 4",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.35-4.35",
  board: "M3 5h8v6H3ZM13 5h8v4h-8ZM13 11h8v8h-8ZM3 13h8v6H3Z",
  context: "M12 2L2 7l10 5 10-5-10-5ZM2 17l10 5 10-5M2 12l10 5 10-5",
  subagent: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a9 9 0 0 1-9 9",
  thought: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z",
  other: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z",
};

/** Who is doing the work: a named Mate (animated 3D face + its bubble accent)
 *  or a coding session's Engine (engine mark + brand accent). */
export type ActivityActor =
  | { kind: "agent"; agent: Agent }
  | { kind: "engine"; engine: Engine };

/** Accent CSS token for live shimmer & active state accents. */
export function actorStyle(actor?: ActivityActor): CSSProperties | undefined {
  if (!actor) return undefined;
  if (actor.kind === "agent") {
    return { "--activity-accent": "var(--mate-bubble-fill, var(--ink))" } as CSSProperties;
  }
  if (actor.engine === "claude") return { "--activity-accent": "var(--brand-claude)" } as CSSProperties;
  if (actor.engine === "gemini") return { "--activity-accent": "var(--brand-gemini)" } as CSSProperties;
  return undefined;
}

/** Seconds since `since` (ms), ticking via direct DOM write so a long thread
 *  never re-renders every second. */
export function Elapsed({ since }: { since: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const tick = () => {
      if (ref.current) ref.current.textContent = duration(Date.now() - since);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since]);
  return <span ref={ref} />;
}

/** Smooth height + opacity collapsible container (CSS grid-rows 0fr -> 1fr).
 *  Mounts immediately on open and unmounts once the close transition ends. */
export function Disclosure({ open, className = "", children }: { open: boolean; className?: string; children: ReactNode }) {
  const [closing, setClosing] = useState(false);
  const [shown, setShown] = useState(open);
  const prevOpen = useRef(open);

  if (prevOpen.current && !open && !closing) {
    setClosing(true);
  }
  prevOpen.current = open;

  useEffect(() => {
    if (open) {
      setClosing(false);
      const id = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(id);
    }
    setShown(false);
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setClosing(false);
      return;
    }
    const timer = setTimeout(() => setClosing(false), 210);
    return () => clearTimeout(timer);
  }, [open]);

  if (!open && !closing) return null;
  return (
    <div
      className={`disclosure-panel${shown && open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      aria-hidden={!open}
      onTransitionEnd={(e) => {
        if (!open && e.target === e.currentTarget && e.propertyName === "grid-template-rows") {
          setClosing(false);
        }
      }}
    >
      <div className="disclosure-inner">{children}</div>
    </div>
  );
}

/** Crisp category icon inside a soft circular node. */
export function StepIcon({ category, state }: { category: StepCategory; state: "running" | "ok" | "failed" | "waiting" | "skipped" }) {
  return (
    <span className={`step-icon step-icon-${state}`} aria-hidden="true">
      <Icon d={STEP_PATHS[category]} size={12} width={1.9} />
    </span>
  );
}
