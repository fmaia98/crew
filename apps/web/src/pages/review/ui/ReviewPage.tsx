import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Actions, State } from "@/entities/yard";
import type { ReviewData, ReviewMoment, SessionMeta } from "@/shared/api";
import { buildOrder, type Chapter, chaptersOf, commentPrompt, groupMoments, questionPrompt, type ReviewTarget, replyTo, rollup } from "../lib/review";
import type { Composer, Sent } from "../model/types";
import { ChapterView } from "./ChapterView";
import { ComposerView, SentThread } from "./ComposerView";
import { Rail } from "./Rail";
import { BuildSteps, Timeline } from "./Timeline";

export function ReviewPage({ meta, state, actions, menu }: { meta: SessionMeta; state: State; actions: Actions; menu?: ReactNode }) {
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
    if (r.review) {
      setData(r.review);
      setError(null);
    } else setError(r.error ?? "The pull request could not be read.");
  }, [actions, sid]);

  const busy = meta.status === "running" || meta.status === "needs_approval";
  useEffect(() => {
    if (busy) return;
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load, busy]);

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || t?.closest("input, textarea, [contenteditable]")) {
        if (e.key === "Escape") setComposer(null);
        return;
      }
      const at = ordered.findIndex((c) => c.key === active);
      if (e.key === "j" || e.key === "k") {
        const next = ordered[Math.max(0, Math.min(ordered.length - 1, at + (e.key === "j" ? 1 : -1)))];
        if (next) showChapter(next.key);
      } else if (e.key === "t") setOrder((o) => (o === "story" ? "build" : "story"));
      else if (e.key === "c" && ordered[at]) {
        e.preventDefault();
        compose(ordered[at], "comment");
      } else if (e.key === "Escape") {
        setComposer(null);
        setMoment(null);
        setSheet(false);
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const back = (
    <button type="button" className="btn-text rv-back" onClick={() => actions.go({ page: "session", id: sid })}>
      ‹ Session
    </button>
  );

  if (!data) {
    return (
      <div className="rv">
        <header className="bar">
          {menu}
          {back}
          <h1>Review</h1>
        </header>
        <div className="rv-empty">
          {error ? (
            <>
              <p>{error}</p>
              <button type="button" className="btn" onClick={load}>
                Try again
              </button>
            </>
          ) : (
            <p className="muted">Reading the pull request…</p>
          )}
        </div>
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
        <button type="button" className="btn-text rv-sheet-btn" onClick={() => setSheet(true)}>
          History
        </button>
        <div className="segmented rv-order" role="group" aria-label="Order">
          <button type="button" aria-pressed={order === "story"} onClick={() => setOrder("story")}>
            Story
          </button>
          <button type="button" aria-pressed={order === "build"} onClick={() => setOrder("build")}>
            Build order
          </button>
        </div>
      </header>
      <div className="rv-cols">
        <nav className="rv-timeline" aria-label="How it was built">
          {timeline}
        </nav>
        <main className="rv-story" ref={storyRef}>
          <div className="rv-head">
            <h1>{pr.title}</h1>
            {summary && <p className="rv-summary">{summary}</p>}
            {data.ask?.text && (
              <div className="rv-ask">
                <button type="button" className="rv-link" aria-expanded={askOpen} onClick={() => setAskOpen(!askOpen)}>
                  Your ask {askOpen ? "▾" : "›"}
                </button>
                {askOpen && <blockquote>{data.ask.text}</blockquote>}
              </div>
            )}
            {storyNote && (
              <p className="rv-note muted">
                {storyNote}
                {!writing && !data.writing && (
                  <button type="button" className="rv-link" onClick={write}>
                    {storyError || stale ? "Write it" : ""}
                  </button>
                )}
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
                  onToggle={() =>
                    setOpen((o) => {
                      const n = new Set(o);
                      if (n.has(c.key)) n.delete(c.key);
                      else n.add(c.key);
                      return n;
                    })
                  }
                  onCite={showMoment}
                  onAsk={(target) => compose(c, "ask", target)}
                  onComment={(target) => compose(c, "comment", target)}
                >
                  {sent
                    .filter((s) => s.chapter === c.key)
                    .map((s, n) => (
                      <SentThread key={n} sent={s} reply={replyTo(items, s.prompt)} />
                    ))}
                  {queue
                    .filter((q) => q.chapter === c.key)
                    .map((q, n) => (
                      <div key={`q${n}`} className="rv-thread queued">
                        <span className="rv-who">Queued</span>
                        <p>{q.text}</p>
                      </div>
                    ))}
                  {composer?.chapter === c.key && (
                    <ComposerView
                      composer={composer}
                      onChange={(text) => setComposer({ ...composer, text })}
                      onSubmit={submit}
                      onCancel={() => setComposer(null)}
                    />
                  )}
                </ChapterView>
              </Fragment>
            ))}
          </div>
          {queue.length > 0 && (
            <div className="rv-tray">
              <span>{queue.length} queued</span>
              <button type="button" className="btn-text" onClick={() => setQueue([])}>
                Discard
              </button>
              <button type="button" className="btn-primary" onClick={sendQueue}>
                Send to session
              </button>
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
