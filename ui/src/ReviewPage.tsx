// The review page: a session's pull request as a story (chapters, most
// important first, code folded) next to how it was built (the session's
// moments, grouped under the same chapters). Both sides link to each other,
// and Ask why / Comment go straight to the session that wrote the code.
// GitHub and agent text is untrusted: everything here renders as text.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReviewData, ReviewHunk, ReviewMoment, SessionMeta } from "./protocol";
import {
  AFTER_REVIEW, buildOrder, chaptersOf, clock, commentPrompt, EARLIER, groupMoments, momentLabel, questionPrompt, replyTo, rollup,
  shownMoment, type Chapter, type ReviewTarget,
} from "./review";
import type { Actions, State } from "./store";

/** `quiet`: one of several comments sent together; the first shows the reply. */
type Sent = { chapter: string; kind: "ask" | "comment"; prompt: string; label: string; quiet?: boolean };
type Composer = { chapter: string; kind: "ask" | "comment"; target: ReviewTarget; text: string };

const ICON: Record<ReviewMoment["kind"], string> = { you: "◉", agent: "◆", commit: "●", test: "▲", edit: "✎", attempt: "✕" };

export function ReviewPage({ meta, state, actions, menu }: { meta: SessionMeta; state: State; actions: Actions; menu?: React.ReactNode }) {
  const sid = meta.id;
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<"story" | "build">("story");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [moment, setMoment] = useState<number | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [queue, setQueue] = useState<{ chapter: string; target: ReviewTarget; text: string }[]>([]);
  const [sent, setSent] = useState<Sent[]>([]);
  const [writing, setWriting] = useState(false);
  const [storyError, setStoryError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const storyRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const tried = useRef(new Set<string>());

  const load = useCallback(async () => {
    const r = await actions.loadReview(sid);
    if (r.review) { setData(r.review); setError(null); } else setError(r.error ?? "The pull request could not be read.");
  }, [actions, sid]);

  // Reload when a turn ends (the agent may have pushed) and every minute.
  const busy = meta.status === "running" || meta.status === "needs_approval";
  useEffect(() => {
    if (busy) return;
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load, busy]);

  // A story for this head, written once per head unless asked again.
  const head = data?.pr.headSha ?? "";
  const needsStory = !!data && data.hunks.length > 0 && (!data.story || data.story.head !== head) && !data.writing;
  const write = useCallback(async () => {
    setWriting(true);
    setStoryError(null);
    const r = await actions.writeStory(sid);
    setWriting(false);
    if (r.error) setStoryError(r.error);
    else await load();
  }, [actions, sid, load]);
  useEffect(() => {
    if (!needsStory || tried.current.has(head)) return;
    tried.current.add(head);
    write();
  }, [needsStory, head, write]);

  const chapters = useMemo(() => (data ? chaptersOf(data) : []), [data]);
  const ordered = useMemo(() => (order === "story" ? chapters : buildOrder(chapters)), [order, chapters]);
  const groups = useMemo(() => (data ? groupMoments(data.moments, chapters) : new Map<number, string>()), [data, chapters]);
  const cited = useMemo(() => new Set(chapters.flatMap((c) => c.cites)), [chapters]);
  const momentById = useMemo(() => new Map((data?.moments ?? []).map((m) => [m.id, m])), [data]);
  const items = state.threads[sid]?.items ?? [];

  const flashIt = (key: string) => {
    setFlash(key);
    setTimeout(() => setFlash((f) => (f === key ? null : f)), 1400);
  };

  const showChapter = (key: string, hunk?: string) => {
    setOpen((o) => new Set(o).add(key));
    setSheet(false);
    requestAnimationFrame(() => {
      const el = document.getElementById(hunk ? `rv-hunk-${hunk}` : `rv-ch-${key}`);
      el?.scrollIntoView({ block: hunk ? "center" : "start", behavior: "smooth" });
      flashIt(hunk ?? key);
    });
  };

  const showMoment = (id: number) => {
    setMoment(id);
    if (window.matchMedia("(max-width: 900px)").matches) setSheet(true);
    requestAnimationFrame(() => {
      document.getElementById(`rv-m-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      flashIt(`m${id}`);
    });
  };

  const clickMoment = (m: ReviewMoment) => {
    const hunk = m.hunks?.[0];
    const key = hunk ? chapters.find((c) => c.hunks.some((h) => h.id === hunk))?.key : undefined;
    if (key && moment !== m.id) {
      setMoment(m.id);
      showChapter(key, hunk);
      return;
    }
    setMoment(moment === m.id ? null : m.id);
  };

  // Scroll-spy: the chapter at the top of the story lights its timeline group.
  useEffect(() => {
    const root = storyRef.current;
    if (!root) return;
    const spy = () => {
      const top = root.getBoundingClientRect().top + 80;
      let current: string | null = null;
      for (const el of root.querySelectorAll<HTMLElement>("[data-chapter]")) {
        if (el.getBoundingClientRect().top <= top) current = el.dataset.chapter ?? null;
      }
      setActive(current ?? ordered[0]?.key ?? null);
    };
    spy();
    root.addEventListener("scroll", spy, { passive: true });
    return () => root.removeEventListener("scroll", spy);
  }, [ordered]);

  const send = (prompt: string, entry: Sent) => {
    actions.send(sid, prompt);
    setSent((s) => [...s, entry]);
  };

  const submit = (how: "now" | "queue") => {
    if (!composer || !data) return;
    const text = composer.text.trim();
    if (composer.kind === "ask") {
      const prompt = questionPrompt(data.pr.number, composer.target, text);
      send(prompt, { chapter: composer.chapter, kind: "ask", prompt, label: text || "Why this change?" });
    } else if (text) {
      if (how === "queue") setQueue((q) => [...q, { chapter: composer.chapter, target: composer.target, text }]);
      else {
        const prompt = commentPrompt(data.pr.number, [{ target: composer.target, text }]);
        send(prompt, { chapter: composer.chapter, kind: "comment", prompt, label: text });
      }
    } else return;
    setComposer(null);
  };

  const sendQueue = () => {
    if (!data || !queue.length) return;
    const prompt = commentPrompt(data.pr.number, queue);
    actions.send(sid, prompt);
    setSent((s) => [...s, ...queue.map((q, n) => ({ chapter: q.chapter, kind: "comment" as const, prompt, label: q.text, quiet: n > 0 }))]);
    setQueue([]);
  };

  const compose = (chapter: Chapter, kind: "ask" | "comment", target?: Partial<ReviewTarget>) => {
    setOpen((o) => new Set(o).add(chapter.key));
    setComposer({ chapter: chapter.key, kind, target: { chapter: chapter.title, ...target }, text: "" });
  };

  // j/k move between chapters, t switches the order, c comments, Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.closest("input, textarea, [contenteditable]")))) {
        if (e.key === "Escape") setComposer(null);
        return;
      }
      const at = ordered.findIndex((c) => c.key === active);
      if (e.key === "j" || e.key === "k") {
        const next = ordered[Math.max(0, Math.min(ordered.length - 1, at + (e.key === "j" ? 1 : -1)))];
        if (next) showChapter(next.key);
      } else if (e.key === "t") setOrder((o) => (o === "story" ? "build" : "story"));
      else if (e.key === "c" && ordered[at]) { e.preventDefault(); compose(ordered[at], "comment"); }
      else if (e.key === "Escape") { setComposer(null); setMoment(null); setSheet(false); }
      else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const back = <button className="btn-text rv-back" onClick={() => actions.go({ page: "session", id: sid })}>‹ Session</button>;

  if (!data) {
    return (
      <div className="rv">
        <header className="bar">{menu}{back}<h1>Review</h1></header>
        <div className="rv-empty">{error ? <><p>{error}</p><button className="btn" onClick={load}>Try again</button></> : <p className="muted">Reading the pull request…</p>}</div>
      </div>
    );
  }

  const pr = data.pr;
  const roll = rollup(data);
  const stale = !!data.story && data.story.head !== head;
  const summary = data.story?.summary;
  const storyNote = writing || data.writing ? "Writing the story…" : storyError ? "Grouped by folder." : stale ? "Story from an earlier push." : null;

  const timeline = (
    <Timeline
      chapters={ordered}
      moments={data.moments}
      groups={groups}
      cited={cited}
      active={active}
      open={moment}
      flash={flash}
      onMoment={clickMoment}
      onChapter={(key) => showChapter(key)}
      onSession={() => actions.go({ page: "session", id: sid })}
      timelineRef={timelineRef}
    />
  );

  return (
    <div className="rv">
      <header className="bar rv-bar">
        {menu}
        {back}
        <span className="rv-num">#{pr.number}</span>
        <span className="rv-spacer" />
        <button className="btn-text rv-sheet-btn" onClick={() => setSheet(true)}>History</button>
        <div className="segmented rv-order" role="group" aria-label="Order">
          <button aria-pressed={order === "story"} onClick={() => setOrder("story")}>Story</button>
          <button aria-pressed={order === "build"} onClick={() => setOrder("build")}>Build order</button>
        </div>
      </header>
      <div className="rv-cols">
        <nav className="rv-timeline" aria-label="How it was built">{timeline}</nav>
        <main className="rv-story" ref={storyRef}>
          <div className="rv-head">
            <h1>{pr.title}</h1>
            {summary && <p className="rv-summary">{summary}</p>}
            {data.ask?.text && (
              <div className="rv-ask">
                <button className="rv-link" aria-expanded={askOpen} onClick={() => setAskOpen(!askOpen)}>Your ask {askOpen ? "▾" : "›"}</button>
                {askOpen && <blockquote>{data.ask.text}</blockquote>}
              </div>
            )}
            {storyNote && (
              <p className="rv-note muted">
                {storyNote}
                {!writing && !data.writing && <button className="rv-link" onClick={write}>{storyError || stale ? "Write it" : ""}</button>}
              </p>
            )}
          </div>
          <div className={`rv-chapters order-${order}`}>
            {ordered.map((c) => (
              <Fragment key={c.key}>
                {order === "build" && <BuildSteps chapter={c} moments={data.moments} groups={groups} cited={cited} onMoment={(m) => showMoment(m.id)} />}
                <ChapterView
                  chapter={c}
                  open={open.has(c.key)}
                  flash={flash}
                  momentAt={(id) => momentById.get(id)}
                  onToggle={() => setOpen((o) => { const n = new Set(o); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })}
                  onCite={showMoment}
                  onAsk={(target) => compose(c, "ask", target)}
                  onComment={(target) => compose(c, "comment", target)}
                >
                  {sent.filter((s) => s.chapter === c.key).map((s, n) => <SentThread key={n} sent={s} reply={replyTo(items, s.prompt)} />)}
                  {queue.filter((q) => q.chapter === c.key).map((q, n) => <div key={`q${n}`} className="rv-thread queued"><span className="rv-who">Queued</span><p>{q.text}</p></div>)}
                  {composer?.chapter === c.key && <ComposerView composer={composer} onChange={(text) => setComposer({ ...composer, text })} onSubmit={submit} onCancel={() => setComposer(null)} />}
                </ChapterView>
              </Fragment>
            ))}
          </div>
          {queue.length > 0 && (
            <div className="rv-tray">
              <span>{queue.length} queued</span>
              <button className="btn-text" onClick={() => setQueue([])}>Discard</button>
              <button className="btn-primary" onClick={sendQueue}>Send to session</button>
            </div>
          )}
        </main>
        <Rail data={data} roll={roll} sid={sid} actions={actions} onChanged={load} />
      </div>
      {sheet && (
        <div className="rv-sheet-scrim" onClick={() => setSheet(false)}>
          <div className="rv-sheet" role="dialog" aria-label="How it was built" onClick={(e) => e.stopPropagation()}>
            <div className="rv-sheet-grip" />
            {timeline}
          </div>
        </div>
      )}
    </div>
  );
}

function Timeline({ chapters, moments, groups, cited, active, open, flash, onMoment, onChapter, onSession, timelineRef }: {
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
  timelineRef: React.RefObject<HTMLDivElement | null>;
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
          <button className="rv-tl-title" onClick={() => chapters.some((c) => c.key === s.key) && onChapter(s.key)}>{s.title}</button>
          {s.rows.map((m) => (
            <div key={m.id} id={`rv-m-${m.id}`} className={`rv-tl-row-wrap ${flash === `m${m.id}` ? "flash" : ""}`}>
              <button className={`rv-tl-row k-${m.kind} ${open === m.id ? "open" : ""}`} title={m.text ?? m.label} onClick={() => onMoment(m)}>
                <span className="rv-tl-icon" aria-hidden>{ICON[m.kind]}</span>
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
          <pre className="rv-code">{m.dropped.map((l, n) => <div key={n} className="ln del"><span className="mk">+</span>{l}</div>)}</pre>
        </>
      ) : m.kind === "commit" ? (
        <p><code>{m.sha}</code> {m.label}</p>
      ) : (
        <p className={m.kind === "you" ? "you" : ""}>{m.text ?? m.label}</p>
      )}
      <button className="rv-link" onClick={onSession}>Open in session ↗</button>
    </div>
  );
}

function BuildSteps({ chapter, moments, groups, cited, onMoment }: { chapter: Chapter; moments: ReviewMoment[]; groups: Map<number, string>; cited: Set<number>; onMoment(m: ReviewMoment): void }) {
  const rows = moments.filter((m) => groups.get(m.id) === chapter.key && shownMoment(m, cited, chapter.key));
  if (!rows.length) return null;
  return (
    <div className="rv-steps">
      {rows.map((m) => (
        <button key={m.id} className={`rv-step k-${m.kind}`} onClick={() => onMoment(m)}>
          <span aria-hidden>{ICON[m.kind]}</span> {momentLabel(m)} <span className="rv-tl-time">{clock(m.at)}</span>
        </button>
      ))}
    </div>
  );
}

function ChapterView({ chapter, open, flash, momentAt, onToggle, onCite, onAsk, onComment, children }: {
  chapter: Chapter;
  open: boolean;
  flash: string | null;
  momentAt(id: number): ReviewMoment | undefined;
  onToggle(): void;
  onCite(id: number): void;
  onAsk(target?: Partial<ReviewTarget>): void;
  onComment(target?: Partial<ReviewTarget>): void;
  children?: React.ReactNode;
}) {
  const cite = chapter.cites.map(momentAt).find(Boolean);
  return (
    <section id={`rv-ch-${chapter.key}`} data-chapter={chapter.key} className={`rv-ch ${open ? "open" : ""} ${flash === chapter.key ? "flash" : ""} kind-${chapter.kind}`}>
      <div className="rv-ch-row">
        <button className="rv-ch-toggle" aria-expanded={open} onClick={onToggle}>
          <span className="rv-chev" aria-hidden>{open ? "▾" : "▸"}</span>
          <span className="rv-ch-title">{chapter.title}</span>
          <span className="rv-stat"><span className="add">+{chapter.add}</span> <span className="del">−{chapter.del}</span></span>
        </button>
        <span className="rv-actions">
          <button className="btn-text" onClick={() => onAsk()}>Ask why</button>
          <button className="btn-text" onClick={() => onComment()}>Comment</button>
        </span>
      </div>
      {open && (
        <div className="rv-ch-body">
          {(chapter.why || cite) && (
            <p className="rv-why">
              {chapter.why}
              {cite && <button className="rv-chip" onClick={() => onCite(cite.id)} title={cite.text ?? cite.label}>{clock(cite.at) || "moment"}</button>}
            </p>
          )}
          {chapter.hunks.map((h) => <HunkView key={h.id} hunk={h} flash={flash === h.id} onAsk={onAsk} onComment={onComment} />)}
          {children}
        </div>
      )}
      {!open && children}
    </section>
  );
}

function HunkView({ hunk, flash, onAsk, onComment }: { hunk: ReviewHunk; flash: boolean; onAsk(t: Partial<ReviewTarget>): void; onComment(t: Partial<ReviewTarget>): void }) {
  let n = hunk.newStart;
  let o = hunk.oldStart;
  return (
    <div id={`rv-hunk-${hunk.id}`} className={`rv-hunk ${flash ? "flash" : ""}`}>
      <div className="rv-file">{hunk.file}{hunk.header && <span className="muted"> · {hunk.header}</span>}</div>
      {hunk.note ? <div className="rv-hunk-note muted">{hunk.note}</div> : (
        <pre className="rv-code">
          {hunk.lines.map((l, i) => {
            const mark = l[0];
            const line = mark === "-" ? o : n;
            if (mark === "-") o++;
            else if (mark === "+") n++;
            else { n++; o++; }
            const target = { file: hunk.file, line, code: l };
            return (
              <div key={i} className={`ln ${mark === "+" ? "add" : mark === "-" ? "del" : ""}`}>
                <span className="no">{line}</span>
                <span className="mk">{mark === " " ? " " : mark}</span>
                {l.slice(1)}
                <span className="ln-actions">
                  <button aria-label="Comment on this line" onClick={() => onComment(target)}>+</button>
                  <button aria-label="Ask why about this line" onClick={() => onAsk(target)}>?</button>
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

function ComposerView({ composer, onChange, onSubmit, onCancel }: { composer: Composer; onChange(text: string): void; onSubmit(how: "now" | "queue"): void; onCancel(): void }) {
  const ask = composer.kind === "ask";
  return (
    <div className="rv-composer">
      {composer.target.file && <div className="rv-composer-at muted">{composer.target.file}{composer.target.line ? `:${composer.target.line}` : ""}</div>}
      <textarea
        autoFocus
        rows={2}
        value={composer.text}
        placeholder={ask ? "Why this change?" : "Comment for the session"}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit("now"); }
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="rv-composer-row">
        <button className="btn-text" onClick={onCancel}>Cancel</button>
        {!ask && <button className="btn" disabled={!composer.text.trim()} onClick={() => onSubmit("queue")}>Queue</button>}
        <button className="btn-primary" disabled={!ask && !composer.text.trim()} onClick={() => onSubmit("now")}>{ask ? "Ask" : "Send"}</button>
      </div>
    </div>
  );
}

function SentThread({ sent, reply }: { sent: Sent; reply: ReturnType<typeof replyTo> }) {
  return (
    <div className="rv-thread">
      <p className="you">{sent.label}</p>
      {sent.quiet ? null : reply.state === "answered" ? <p className="agent">{reply.text}</p> : <p className="agent muted">{reply.state === "unsent" ? "Sending…" : "Working…"}</p>}
    </div>
  );
}

function Rail({ data, roll, sid, actions, onChanged }: { data: ReviewData; roll: ReturnType<typeof rollup>; sid: string; actions: Actions; onChanged(): void }) {
  const pr = data.pr;
  const [detail, setDetail] = useState<"checks" | "threads" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState<"merge" | "approve" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (what: "merge" | "approve") => {
    setPending(what);
    setProblem(null);
    const r = what === "merge" ? await actions.mergePr(sid, pr.number, "squash") : await actions.approvePr(sid, pr.number);
    setPending(null);
    setConfirm(false);
    if (r.error) setProblem(r.error);
    else onChanged();
  };
  const checks = { passed: ["ok", "✓", "Checks"], failed: ["bad", "✕", "Checks"], running: ["run", "…", "Checks"], none: ["", "–", "No checks"] }[roll.checks];
  const decision = pr.reviewDecision === "APPROVED" ? "Approved" : pr.reviewDecision === "CHANGES_REQUESTED" ? "Changes asked" : "Not reviewed";
  const done = pr.state !== "OPEN";
  return (
    <aside className="rv-rail" aria-label="Status">
      <button className={`rv-st ${checks[0]}`} aria-expanded={detail === "checks"} onClick={() => setDetail(detail === "checks" ? null : "checks")}>
        <span className="rv-st-icon">{checks[1]}</span>{checks[2]}
      </button>
      {detail === "checks" && (
        <ul className="rv-detail">
          {pr.checks.map((c, n) => <li key={n} className={c.result}>{c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer">{c.name}</a> : c.name} <span className="muted">{c.result}</span></li>)}
        </ul>
      )}
      <div className={`rv-st ${pr.reviewDecision === "APPROVED" ? "ok" : ""}`}><span className="rv-st-icon">{pr.reviewDecision === "APPROVED" ? "✓" : "○"}</span>{decision}</div>
      <button className={`rv-st ${roll.open ? "warn" : ""}`} aria-expanded={detail === "threads"} onClick={() => setDetail(detail === "threads" ? null : "threads")}>
        <span className="rv-st-icon">{roll.open ? roll.open : "✓"}</span>{roll.open ? "Open threads" : "No open threads"}
      </button>
      {detail === "threads" && (
        <ul className="rv-detail">
          {pr.threads.filter((t) => !t.resolved).map((t, n) => (
            <li key={n}><span className="muted">{t.path}{t.line ? `:${t.line}` : ""}</span><br />{t.comments[0]?.body.slice(0, 200)}</li>
          ))}
        </ul>
      )}
      <div className="rv-rail-actions">
        {done ? (
          <div className={`rv-st ${pr.state === "MERGED" ? "merged" : ""}`}>{pr.state === "MERGED" ? "Merged" : "Closed"}</div>
        ) : confirm ? (
          <div className="rv-confirm">
            <p>Squash and merge #{pr.number}?</p>
            <button className="btn-primary" disabled={pending === "merge"} onClick={() => run("merge")}>{pending === "merge" ? "Merging…" : "Merge"}</button>
            <button className="btn-text" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        ) : (
          <>
            <button className="btn" disabled={!!pending || pr.reviewDecision === "APPROVED"} onClick={() => run("approve")}>{pending === "approve" ? "Approving…" : "Approve"}</button>
            <button className="btn-primary" disabled={pr.isDraft} onClick={() => setConfirm(true)}>Merge</button>
          </>
        )}
        {problem && <p className="rv-problem">{problem}</p>}
        <a className="rv-link" href={pr.url} target="_blank" rel="noopener noreferrer">GitHub ↗</a>
      </div>
    </aside>
  );
}
