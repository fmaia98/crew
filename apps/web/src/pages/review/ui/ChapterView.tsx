import type { ReactNode } from "react";
import type { ReviewHunk, ReviewMoment } from "@/shared/api";
import { type Chapter, clock, type ReviewTarget } from "../lib/review";

export function ChapterView({
  chapter,
  open,
  flash,
  momentAt,
  onToggle,
  onCite,
  onAsk,
  onComment,
  children,
}: {
  chapter: Chapter;
  open: boolean;
  flash: string | null;
  momentAt(id: number): ReviewMoment | undefined;
  onToggle(): void;
  onCite(id: number): void;
  onAsk(target?: Partial<ReviewTarget>): void;
  onComment(target?: Partial<ReviewTarget>): void;
  children?: ReactNode;
}) {
  const cite = chapter.cites.map(momentAt).find(Boolean);
  return (
    <section
      id={`rv-ch-${chapter.key}`}
      data-chapter={chapter.key}
      className={`rv-ch ${open ? "open" : ""} ${flash === chapter.key ? "flash" : ""} kind-${chapter.kind}`}
    >
      <div className="rv-ch-row">
        <button type="button" className="rv-ch-toggle" aria-expanded={open} onClick={onToggle}>
          <span className="rv-chev" aria-hidden>
            {open ? "▾" : "▸"}
          </span>
          <span className="rv-ch-title">{chapter.title}</span>
          <span className="rv-stat">
            <span className="add">+{chapter.add}</span> <span className="del">−{chapter.del}</span>
          </span>
        </button>
        <span className="rv-actions">
          <button type="button" className="btn-text" onClick={() => onAsk()}>
            Ask why
          </button>
          <button type="button" className="btn-text" onClick={() => onComment()}>
            Comment
          </button>
        </span>
      </div>
      {open && (
        <div className="rv-ch-body">
          {(chapter.why || cite) && (
            <p className="rv-why">
              {chapter.why}
              {cite && (
                <button type="button" className="rv-chip" onClick={() => onCite(cite.id)} title={cite.text ?? cite.label}>
                  {clock(cite.at) || "moment"}
                </button>
              )}
            </p>
          )}
          {chapter.hunks.map((h) => (
            <HunkView key={h.id} hunk={h} flash={flash === h.id} onAsk={onAsk} onComment={onComment} />
          ))}
          {children}
        </div>
      )}
      {!open && children}
    </section>
  );
}

function HunkView({
  hunk,
  flash,
  onAsk,
  onComment,
}: {
  hunk: ReviewHunk;
  flash: boolean;
  onAsk(t: Partial<ReviewTarget>): void;
  onComment(t: Partial<ReviewTarget>): void;
}) {
  let n = hunk.newStart;
  let o = hunk.oldStart;
  return (
    <div id={`rv-hunk-${hunk.id}`} className={`rv-hunk ${flash ? "flash" : ""}`}>
      <div className="rv-file">
        {hunk.file}
        {hunk.header && <span className="muted"> · {hunk.header}</span>}
      </div>
      {hunk.note ? (
        <div className="rv-hunk-note muted">{hunk.note}</div>
      ) : (
        <pre className="rv-code">
          {hunk.lines.map((l, i) => {
            const mark = l[0];
            const line = mark === "-" ? o : n;
            if (mark === "-") o++;
            else if (mark === "+") n++;
            else {
              n++;
              o++;
            }
            const target = { file: hunk.file, line, code: l };
            return (
              <div key={i} className={`ln ${mark === "+" ? "add" : mark === "-" ? "del" : ""}`}>
                <span className="no">{line}</span>
                <span className="mk">{mark === " " ? " " : mark}</span>
                {l.slice(1)}
                <span className="ln-actions">
                  <button type="button" aria-label="Comment on this line" onClick={() => onComment(target)}>
                    +
                  </button>
                  <button type="button" aria-label="Ask why about this line" onClick={() => onAsk(target)}>
                    ?
                  </button>
                </span>
              </div>
            );
          })}
          {hunk.cut ? <div className="ln muted">… {hunk.cut} more lines</div> : null}
        </pre>
      )}
    </div>
  );
}
