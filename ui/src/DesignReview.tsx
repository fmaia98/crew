// Review a Claude design in Crew (docs/VISUAL_TOOLS.md, W1 D4). yardd
// publishes each captured round as the design session's `design` artifact;
// this is its view. Comments are pins on a frame, saved as artifact edits so
// each one reaches the designer with its next turn; "Ask for a revision"
// sends the request with the round's unsent pins as a normal message.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { ArtifactViewProps } from "./artifactKinds";
import type { Artifact, DesignPick } from "./protocol";
import { START_CAMERA, cameraTransform, keyCamera, panCamera, wheelCamera, zoomCamera, type Camera } from "./camera";
import { frameLabel } from "./DesignCard";

export interface DesignComment {
  id: string;
  round: number;
  frame: string;
  /** Where on the frame, as fractions of its width and height. */
  x: number;
  y: number;
  text: string;
  /** Already sent to the designer with a revision request. */
  sent?: boolean;
}

export interface DesignRound {
  round: number;
  at: number | null;
  frames: string[];
}

export interface DesignData {
  url: string | null;
  directions: string[];
  sizes: string[];
  rounds: DesignRound[];
  comments: DesignComment[];
  /** The direction picked for hand-back (D5), and how far its spec is. */
  picked: DesignPick | null;
}

const FRAME = /^[\w.-]{1,120}\.html$/;
const LETTERS = "ABCD";

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const fraction = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/** The link opens Claude Design and nothing else. */
function designUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname === "claude.ai" ? url.href : null;
  } catch {
    return null;
  }
}

function comment(v: unknown): DesignComment | null {
  const c = record(v);
  const x = fraction(c.x);
  const y = fraction(c.y);
  if (typeof c.id !== "string" || typeof c.round !== "number" || typeof c.frame !== "string" || !FRAME.test(c.frame)) return null;
  if (x === null || y === null || typeof c.text !== "string") return null;
  return { id: c.id, round: c.round, frame: c.frame, x, y, text: c.text, ...(c.sent === true ? { sent: true } : {}) };
}

/** The artifact's data, typed. It comes over the wire, so what does not fit is dropped. */
export function designData(raw: unknown): DesignData {
  const d = record(raw);
  const rounds: DesignRound[] = list(d.rounds).flatMap((v) => {
    const r = record(v);
    if (typeof r.round !== "number") return [];
    const frames = list(r.frames).filter((f): f is string => typeof f === "string" && FRAME.test(f));
    return [{ round: r.round, at: typeof r.at === "number" ? r.at : null, frames }];
  });
  const count = typeof d.directions === "number" ? Math.min(LETTERS.length, Math.max(0, Math.floor(d.directions))) : 0;
  const seen = rounds.flatMap((r) => r.frames.map((f) => /^([A-D])-/.exec(f)?.[1])).filter((l): l is string => !!l);
  const directions = [...new Set([...LETTERS.slice(0, count), ...seen])].sort();
  const sizes = list(d.sizes).filter((s): s is string => typeof s === "string");
  const comments = list(d.comments).map(comment).filter((c): c is DesignComment => !!c);
  const p = record(d.picked);
  const picked: DesignPick | null =
    typeof p.direction === "string" && /^[A-D]$/.test(p.direction) && typeof p.round === "number" && (p.status === "writing" || p.status === "done" || p.status === "failed")
      ? { direction: p.direction, round: p.round, status: p.status }
      : null;
  return { url: designUrl(d.url), directions, sizes, rounds, comments, picked };
}

/** A frame's pins in one round, numbered in the order they were made. */
export function pinsOn(comments: DesignComment[], round: number, frame: string) {
  return comments.filter((c) => c.round === round && c.frame === frame).map((c, i) => ({ ...c, n: i + 1 }));
}

/** The context line a comment adds to the designer's next turn. */
export function commentChange(c: DesignComment): string {
  return `Comment on ${frameLabel(c.frame)} (R${c.round}): ${c.text}`;
}

const percent = (f: number) => Math.round(f * 100);

/** The message a revision request sends: the owner's words, then where each unsent pin of the round sits. */
export function revisionMessage(text: string, comments: DesignComment[], round: number): string {
  const pins = comments.filter((c) => c.round === round && !c.sent);
  const lines = [`Revision request for round ${round}:`];
  if (text.trim()) lines.push("", text.trim());
  if (pins.length) {
    lines.push("", `Comments on round ${round}:`);
    pins.forEach((c, i) => lines.push(`${i + 1}. ${frameLabel(c.frame)}, at ${percent(c.x)}% across and ${percent(c.y)}% down: ${c.text}`));
  }
  lines.push("", "Make the next round from this; keep what was not mentioned.");
  return lines.join("\n");
}

const SIZE: Record<string, { w: number; h: number }> = { desktop: { w: 1440, h: 900 }, iphone: { w: 390, h: 844 } };
const sizeOf = (frame: string) => (frame.includes("iphone") ? "iphone" : "desktop");

/** The scale that fits a frame's natural width into its box. */
function useFit(width: number) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, el.clientWidth / width) || 0.25);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width]);
  return { box, scale };
}

type Draft = { frame: string; x: number; y: number; text: string };

function Frame({ artifact, round, frame, comments, draft, setDraft, save, remove, actions }: {
  artifact: Artifact;
  round: number;
  frame: string;
  comments: DesignComment[];
  draft: Draft | null;
  setDraft(d: Draft | null): void;
  save(d: Draft): Promise<boolean>;
  remove(id: string): void;
  actions: ArtifactViewProps["actions"];
}) {
  const label = frameLabel(frame);
  const size = SIZE[sizeOf(frame)];
  const { box, scale } = useFit(size.w);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    setHtml(null);
    setError(null);
    void actions.designFrame(artifact.sessionId, round, frame).then((r) => {
      if (!live) return;
      if ("html" in r) setHtml(r.html);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [artifact.sessionId, round, frame]);
  const pins = pinsOn(comments, round, frame);
  const mine = draft?.frame === frame ? draft : null;
  const pin = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    // A keyboard press has no pointer: the pin goes in the middle.
    const at = e.detail === 0 || !r.width ? { x: 0.5, y: 0.5 } : { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    setDraft({ frame, x: Math.min(1, Math.max(0, at.x)), y: Math.min(1, Math.max(0, at.y)), text: mine?.text ?? "" });
  };
  return (
    <figure className={`design-frame ${sizeOf(frame)}`}>
      <figcaption className="design-frame-label small">{label}</figcaption>
      <div ref={box} className="design-frame-box" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
        {html != null ? (
          <iframe title={`${label}, round ${round}`} sandbox="" referrerPolicy="no-referrer" srcDoc={html} tabIndex={-1}
            style={{ width: size.w, height: size.h, transform: `scale(${scale})` }} />
        ) : error ? (
          <span className="bad small" role="alert">{error}</span>
        ) : (
          <span className="design-spin" aria-hidden="true" />
        )}
        <button type="button" className="design-frame-hit" aria-label={`Comment on ${label}`} onClick={pin} />
        {pins.map((p) => (
          <span key={p.id} className={`design-pin ${p.sent ? "sent" : ""}`} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} aria-hidden="true">{p.n}</span>
        ))}
        {mine && <span className="design-pin design-pin-draft" style={{ left: `${mine.x * 100}%`, top: `${mine.y * 100}%` }} aria-hidden="true">{pins.length + 1}</span>}
      </div>
      {mine && (
        <form className="design-comment-form" onSubmit={(e) => {
          e.preventDefault();
          if (!mine.text.trim()) return;
          setSaving(true);
          void save(mine).then((ok) => {
            setSaving(false);
            if (ok) setDraft(null);
          });
        }}>
          <textarea autoFocus aria-label={`Comment ${pins.length + 1} on ${label}`} placeholder="What should change here?" rows={2} value={mine.text}
            onChange={(e) => setDraft({ ...mine, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }} />
          <div className="design-comment-actions">
            <button type="button" className="btn-text btn-small" onClick={() => setDraft(null)}>Cancel</button>
            <button type="submit" className="btn btn-small" disabled={saving || !mine.text.trim()}>Comment</button>
          </div>
        </form>
      )}
      {pins.length > 0 && (
        <ol className="design-comments" aria-label={`Comments on ${label}`}>
          {pins.map((p) => (
            <li key={p.id} className={p.sent ? "sent" : ""}>
              <span className="design-pin-n" aria-hidden="true">{p.n}</span>
              <span className="design-comment-text">{p.text}</span>
              {p.sent ? (
                <span className="muted small">sent</span>
              ) : (
                <button type="button" className="btn-text btn-small" aria-label={`Delete comment ${p.n} on ${label}`} onClick={() => remove(p.id)}>Delete</button>
              )}
            </li>
          ))}
        </ol>
      )}
    </figure>
  );
}

/** The frames on a board the owner moves with a drag, a wheel or the keys;
 *  a click that ends a drag is not a click on a frame. */
function Board({ children }: { children: ReactNode }) {
  const [camera, setCamera] = useState<Camera>(START_CAMERA);
  const [panning, setPanning] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; from: { x: number; y: number }; camera: Camera; moved: boolean } | null>(null);
  // Every finger on the board, so a second one turns the drag into a pinch.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const swallow = useRef(0);

  const middle = () => ({ x: (board.current?.clientWidth ?? 0) / 2, y: (board.current?.clientHeight ?? 0) / 2 });
  const zoomBy = (factor: number) => setCamera((now) => zoomCamera(now, middle(), factor));

  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const local = (event: { clientX: number; clientY: number }) => {
      const box = el.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = local(event);
      setCamera((now) => wheelCamera(now, at, event));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    // A trackpad pinch in Safari and the Mac app comes as its own gesture, not a wheel.
    let gesture = 0;
    const start = () => { gesture = 1; };
    const change = (event: Event) => {
      const scale = (event as Event & { scale?: number }).scale;
      if (!scale || !gesture) return;
      event.preventDefault();
      const at = local(event as Event & { clientX: number; clientY: number });
      setCamera((now) => zoomCamera(now, at, scale / gesture));
      gesture = scale;
    };
    el.addEventListener("gesturestart", start);
    el.addEventListener("gesturechange", change);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", start);
      el.removeEventListener("gesturechange", change);
    };
  }, []);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // The zoom pill and a comment box answer their own presses; a drag never
    // starts on them, so selecting text in the box does not move the board.
    if ((event.target as Element).closest(".design-zoom, textarea, input, select, button, a")) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size > 1) {
      // A second finger makes it a pinch, from the gap the two started at.
      const [a, b] = [...fingers.current.values()];
      drag.current = null;
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
      setPanning(false);
      return;
    }
    drag.current = { id: event.pointerId, from: { x: event.clientX, y: event.clientY }, camera, moved: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size > 1) {
      const [a, b] = [...fingers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const box = event.currentTarget.getBoundingClientRect();
      const at = { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top };
      const last = pinch.current;
      pinch.current = distance;
      if (last) setCamera((now) => zoomCamera(now, at, distance / last));
      return;
    }
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.from.x;
    const dy = event.clientY - active.from.y;
    if (!active.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      active.moved = true;
      setPanning(true);
      // Capture only once it is a drag: capturing on press would retarget the
      // click away from a frame or a button.
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
    }
    setCamera(panCamera(active.camera, dx, dy));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(event.pointerId);
    if (fingers.current.size < 2) pinch.current = null;
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
    if (active.moved) swallow.current = Date.now() + 400;
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    // Only the board itself: a comment box inside it keeps its own +, - and arrows.
    if (event.target !== event.currentTarget) return;
    const next = keyCamera(camera, event.key, middle());
    if (!next) return;
    event.preventDefault();
    setCamera(next);
  };

  return (
    <div
      ref={board}
      className={`design-board ${panning ? "panning" : ""}`}
      role="group"
      aria-label="Design frames board"
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={key}
      onClickCapture={(event) => {
        if (Date.now() >= swallow.current) return;
        swallow.current = 0;
        // The zoom pill answers its own clicks; only a frame is left alone after a drag.
        if ((event.target as Element).closest(".design-zoom")) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="design-board-canvas" style={{ transform: cameraTransform(camera) }}>{children}</div>
      <div className="design-zoom" role="toolbar" aria-label="Board zoom">
        <button type="button" className="btn btn-small" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>−</button>
        <button type="button" className="btn btn-small design-board-zoom" aria-label="Reset zoom" onClick={() => setCamera(START_CAMERA)}>{Math.round(camera.scale * 100)}%</button>
        <button type="button" className="btn btn-small" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</button>
      </div>
    </div>
  );
}

type Filter = "both" | "desktop" | "iphone";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "both", label: "Both" },
  { id: "desktop", label: "Desktop" },
  { id: "iphone", label: "iPhone" },
];

let made = 0;
const newId = () => `c${Date.now().toString(36)}${(made++).toString(36)}`;

export function DesignView({ artifact, actions, edit }: ArtifactViewProps) {
  const d = designData(artifact.data);
  const latest = d.rounds[d.rounds.length - 1]?.round ?? null;
  const [picked, setPicked] = useState<number | null>(null);
  const round = d.rounds.find((r) => r.round === picked) ?? d.rounds[d.rounds.length - 1];
  // A new round moves the view to it.
  useEffect(() => setPicked(null), [latest]);
  const [filter, setFilter] = useState<Filter>("both");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ask, setAsk] = useState("");
  const [sending, setSending] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  if (!round) return <p className="artifact-state muted">No frames yet. They show here when the first round is in.</p>;

  const frames = round.frames.filter((f) => filter === "both" || sizeOf(f) === filter);
  const columns = d.directions.length ? d.directions : ["?"];
  const byDirection = (letter: string) => frames.filter((f) => (letter === "?" ? true : f.startsWith(`${letter}-`)));
  const other = d.directions.length ? frames.filter((f) => !d.directions.some((l) => f.startsWith(`${l}-`))) : [];
  const unsent = d.comments.filter((c) => c.round === round.round && !c.sent);

  const save = async (next: Draft) => {
    const c: DesignComment = { id: newId(), round: round.round, frame: next.frame, x: next.x, y: next.y, text: next.text.trim() };
    const result = await edit({ data: { comments: [...d.comments, c] } }, { change: commentChange(c) });
    return !result.error;
  };
  const remove = (id: string) => {
    const gone = d.comments.find((c) => c.id === id);
    if (!gone) return;
    void edit({ data: { comments: d.comments.filter((c) => c.id !== id) } }, { change: `Removed the comment on ${frameLabel(gone.frame)} (R${gone.round}): ${gone.text}` });
  };
  const revise = async () => {
    if (!ask.trim() && !unsent.length) return;
    setSending(true);
    const text = revisionMessage(ask, d.comments, round.round);
    // Marked sent first, so the edit's context line rides this same turn.
    if (unsent.length) {
      const ids = new Set(unsent.map((c) => c.id));
      const result = await edit(
        { data: { comments: d.comments.map((c) => (ids.has(c.id) ? { ...c, sent: true } : c)) } },
        { change: `Sent ${unsent.length === 1 ? "1 comment" : `${unsent.length} comments`} on round ${round.round} with a revision request` },
      );
      if (result.error) return setSending(false);
    }
    actions.send(artifact.sessionId, text);
    setAsk("");
    setSending(false);
  };

  const pick = async (letter: string) => {
    setPickError(null);
    setPicking(letter);
    const result = await actions.pickDesign(artifact.sessionId, letter, round.round);
    setPicking(null);
    if (result.error) setPickError(result.error);
  };
  const writing = d.picked?.status === "writing";
  const pickState = (letter: string) => {
    const p = d.picked;
    if (!p || p.direction !== letter || p.round !== round.round) return null;
    if (p.status === "writing") return "Claude is writing its spec…";
    if (p.status === "done") return "Picked · handed back";
    return null;
  };

  const column = (title: string, list: string[], letter?: string) => (
    <section key={title} className="design-direction" aria-label={title}>
      <div className="design-direction-head">
        <h3 className="design-direction-title">{title}</h3>
        <span className="spacer" />
        {letter && (pickState(letter) ? (
          <span className={`design-picked ${d.picked?.status === "writing" ? "writing" : ""}`} role="status">{pickState(letter)}</span>
        ) : (
          <button type="button" className="btn btn-small" disabled={writing || picking !== null || !list.length} onClick={() => void pick(letter)}>
            Pick {letter}
          </button>
        ))}
      </div>
      {list.length ? list.map((f) => (
        <Frame key={`${round.round}/${f}`} artifact={artifact} round={round.round} frame={f} comments={d.comments}
          draft={draft} setDraft={setDraft} save={save} remove={remove} actions={actions} />
      )) : <p className="muted small">No {filter === "both" ? "" : `${FILTERS.find((x) => x.id === filter)?.label} `}frames in this round.</p>}
    </section>
  );

  return (
    <div className="design-review">
      <div className="design-review-bar">
        {d.rounds.length > 1 && (
          <div className="segmented" role="group" aria-label="Round">
            {d.rounds.map((r) => (
              <button key={r.round} type="button" aria-pressed={r.round === round.round} onClick={() => { setDraft(null); setPicked(r.round); }}>R{r.round}</button>
            ))}
          </div>
        )}
        <div className="segmented" role="group" aria-label="Frame size">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <span className="spacer" />
        {d.url && <a className="small design-out" href={d.url} target="_blank" rel="noopener noreferrer">Open in Claude Design ↗</a>}
      </div>
      {pickError && <p className="error-line small" role="alert">{pickError}</p>}
      <p className="muted small design-review-hint">Round {round.round}{round.round !== latest ? ` of ${latest}` : ""}. Click a frame to pin a comment, drag the board to move it, and pinch or ⌘-scroll to zoom.</p>
      <Board>
        <div className="design-columns">
          {columns.map((l) => (l === "?" ? column("Frames", byDirection(l)) : column(`Direction ${l}`, byDirection(l), l)))}
          {other.length > 0 && column("Other", other)}
        </div>
      </Board>
      <form className="design-revise" onSubmit={(e) => { e.preventDefault(); void revise(); }}>
        <textarea aria-label="Revision request" placeholder={`What should round ${(latest ?? 0) + 1} change?`} rows={2} value={ask} onChange={(e) => setAsk(e.target.value)} />
        <div className="design-revise-row">
          <span className="muted small">{unsent.length ? `${unsent.length === 1 ? "1 comment" : `${unsent.length} comments`} on R${round.round} go with it` : "Pins you add go with it"}</span>
          <span className="spacer" />
          <button type="submit" className="btn-primary btn-claude btn-small" disabled={sending || (!ask.trim() && !unsent.length)}>
            Ask for a revision
          </button>
        </div>
      </form>
    </div>
  );
}

/** The thread's card: where the design stands, in a line. */
export function DesignArtifactCard({ artifact }: { artifact: Artifact }) {
  const d = designData(artifact.data);
  const last = d.rounds[d.rounds.length - 1];
  if (!last) return null;
  const unsent = d.comments.filter((c) => !c.sent).length;
  return (
    <div className="design-card-preview">
      <div className="design-card-grid" aria-hidden="true">
        {last.frames.slice(0, 8).map((f) => <span key={f} className={sizeOf(f)}>{f.slice(0, 1)}</span>)}
      </div>
      <p className="small">
        Round {last.round} · {d.directions.length === 1 ? "1 direction" : `${d.directions.length} directions`}
        {d.comments.length > 0 && ` · ${d.comments.length === 1 ? "1 comment" : `${d.comments.length} comments`}${unsent ? `, ${unsent} not sent` : ""}`}
      </p>
    </div>
  );
}
