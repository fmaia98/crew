import type { RefObject } from "react";
import type { ReviewMoment } from "@/shared/api";
import { AFTER_REVIEW, type Chapter, clock, EARLIER, momentLabel, shownMoment } from "../lib/review";
import { ICON } from "./icons";

export function Timeline({
  chapters,
  moments,
  groups,
  cited,
  active,
  open,
  flash,
  onMoment,
  onChapter,
  onSession,
  timelineRef,
}: {
  chapters: Chapter[];
  moments: ReviewMoment[];
  groups: Map<number, string>;
  cited: Set<number>;
  active: string | null;
  open: number | null;
  flash: string | null;
  onMoment(m: ReviewMoment): void;
  onChapter(key: string): void;
  onSession(): void;
  timelineRef: RefObject<HTMLDivElement | null>;
}) {
  const sections: { key: string; title: string; rows: ReviewMoment[] }[] = [];
  const earlier = moments.filter((m) => groups.get(m.id) === EARLIER && shownMoment(m, cited, EARLIER));
  if (earlier.length) sections.push({ key: EARLIER, title: "Before", rows: earlier });
  for (const c of chapters) {
    const rows = moments.filter((m) => groups.get(m.id) === c.key && shownMoment(m, cited, c.key));
    if (rows.length) sections.push({ key: c.key, title: c.title, rows });
  }
  const after = moments.filter((m) => groups.get(m.id) === AFTER_REVIEW && shownMoment(m, cited, AFTER_REVIEW));
  if (after.length) sections.push({ key: AFTER_REVIEW, title: "After your review", rows: after });
  return (
    <div className="rv-tl" ref={timelineRef}>
      {sections.map((s) => (
        <section key={s.key} className={`rv-tl-group ${active === s.key ? "active" : ""}`}>
          <button type="button" className="rv-tl-title" onClick={() => chapters.some((c) => c.key === s.key) && onChapter(s.key)}>
            {s.title}
          </button>
          {s.rows.map((m) => (
            <div key={m.id} id={`rv-m-${m.id}`} className={`rv-tl-row-wrap ${flash === `m${m.id}` ? "flash" : ""}`}>
              <button type="button" className={`rv-tl-row k-${m.kind} ${open === m.id ? "open" : ""}`} title={m.text ?? m.label} onClick={() => onMoment(m)}>
                <span className="rv-tl-icon" aria-hidden>
                  {ICON[m.kind]}
                </span>
                <span className="rv-tl-label">{momentLabel(m)}</span>
                <span className="rv-tl-time">{clock(m.at)}</span>
              </button>
              {open === m.id && <Excerpt m={m} onSession={onSession} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function Excerpt({ m, onSession }: { m: ReviewMoment; onSession(): void }) {
  return (
    <div className="rv-excerpt">
      {m.kind === "attempt" && m.dropped ? (
        <>
          <div className="rv-excerpt-tag">Not in the PR · {m.file}</div>
          <pre className="rv-code">
            {m.dropped.map((l, n) => (
              <div key={n} className="ln del">
                <span className="mk">+</span>
                {l}
              </div>
            ))}
          </pre>
        </>
      ) : m.kind === "commit" ? (
        <p>
          <code>{m.sha}</code> {m.label}
        </p>
      ) : (
        <p className={m.kind === "you" ? "you" : ""}>{m.text ?? m.label}</p>
      )}
      <button type="button" className="rv-link" onClick={onSession}>
        Open in session ↗
      </button>
    </div>
  );
}

export function BuildSteps({
  chapter,
  moments,
  groups,
  cited,
  onMoment,
}: {
  chapter: Chapter;
  moments: ReviewMoment[];
  groups: Map<number, string>;
  cited: Set<number>;
  onMoment(m: ReviewMoment): void;
}) {
  const rows = moments.filter((m) => groups.get(m.id) === chapter.key && shownMoment(m, cited, chapter.key));
  if (!rows.length) return null;
  return (
    <div className="rv-steps">
      {rows.map((m) => (
        <button type="button" key={m.id} className={`rv-step k-${m.kind}`} onClick={() => onMoment(m)}>
          <span aria-hidden>{ICON[m.kind]}</span> {momentLabel(m)} <span className="rv-tl-time">{clock(m.at)}</span>
        </button>
      ))}
    </div>
  );
}
