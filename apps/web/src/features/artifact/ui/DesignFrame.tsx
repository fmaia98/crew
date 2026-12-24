import { type MouseEvent, useEffect, useRef, useState } from "react";
import { frameLabel } from "@/entities/design";
import type { Artifact } from "@/shared/api";
import { type DesignComment, pinsOn, SIZE, sizeOf } from "../lib/designData";
import type { ArtifactViewProps } from "../model/types";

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

export type Draft = { frame: string; x: number; y: number; text: string };

export function Frame({
  artifact,
  round,
  frame,
  comments,
  draft,
  setDraft,
  save,
  remove,
  actions,
}: {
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
    const at = e.detail === 0 || !r.width ? { x: 0.5, y: 0.5 } : { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    setDraft({ frame, x: Math.min(1, Math.max(0, at.x)), y: Math.min(1, Math.max(0, at.y)), text: mine?.text ?? "" });
  };
  return (
    <figure className={`design-frame ${sizeOf(frame)}`}>
      <figcaption className="design-frame-label small">{label}</figcaption>
      <div ref={box} className="design-frame-box" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
        {html != null ? (
          <iframe
            title={`${label}, round ${round}`}
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={html}
            tabIndex={-1}
            style={{ width: size.w, height: size.h, transform: `scale(${scale})` }}
          />
        ) : error ? (
          <span className="bad small" role="alert">
            {error}
          </span>
        ) : (
          <span className="design-spin" aria-hidden="true" />
        )}
        <button type="button" className="design-frame-hit" aria-label={`Comment on ${label}`} onClick={pin} />
        {pins.map((p) => (
          <span key={p.id} className={`design-pin ${p.sent ? "sent" : ""}`} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} aria-hidden="true">
            {p.n}
          </span>
        ))}
        {mine && (
          <span className="design-pin design-pin-draft" style={{ left: `${mine.x * 100}%`, top: `${mine.y * 100}%` }} aria-hidden="true">
            {pins.length + 1}
          </span>
        )}
      </div>
      {mine && (
        <form
          className="design-comment-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mine.text.trim()) return;
            setSaving(true);
            void save(mine).then((ok) => {
              setSaving(false);
              if (ok) setDraft(null);
            });
          }}
        >
          <textarea
            autoFocus
            aria-label={`Comment ${pins.length + 1} on ${label}`}
            placeholder="What should change here?"
            rows={2}
            value={mine.text}
            onChange={(e) => setDraft({ ...mine, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="design-comment-actions">
            <button type="button" className="btn-text btn-small" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-small" disabled={saving || !mine.text.trim()}>
              Comment
            </button>
          </div>
        </form>
      )}
      {pins.length > 0 && (
        <ol className="design-comments" aria-label={`Comments on ${label}`}>
          {pins.map((p) => (
            <li key={p.id} className={p.sent ? "sent" : ""}>
              <span className="design-pin-n" aria-hidden="true">
                {p.n}
              </span>
              <span className="design-comment-text">{p.text}</span>
              {p.sent ? (
                <span className="muted small">sent</span>
              ) : (
                <button type="button" className="btn-text btn-small" aria-label={`Delete comment ${p.n} on ${label}`} onClick={() => remove(p.id)}>
                  Delete
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </figure>
  );
}
