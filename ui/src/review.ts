// The review page's model: a PR's hunks as chapters (from the written story,
// or by folder until there is one), the session's moments grouped under them,
// and the prompts the page sends to the session.
import type { Item, ReviewChapter, ReviewData, ReviewHunk, ReviewMoment } from "./protocol";

export interface Chapter {
  key: string;
  title: string;
  why: string;
  kind: ReviewChapter["kind"];
  hunks: ReviewHunk[];
  cites: number[];
  add: number;
  del: number;
  /** The earliest moment that wrote one of its hunks, for build order. */
  firstMoment: number | null;
}

const TESTS = /(^|\/)(tests?|__tests__|spec|fixtures?|testdata|e2e)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py|rs)$|(^|\/)demo\.json$/i;
const ROUTINE = /(^|\/)(Cargo\.lock|bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|go\.sum|Podfile\.lock)$|\.snap$/;

/** Where a file goes when no story groups it: tests, routine, or its folder. */
export function areaOf(file: string): { kind: ReviewChapter["kind"]; title: string } {
  if (TESTS.test(file)) return { kind: "tests", title: "Tests and fixtures" };
  if (ROUTINE.test(file)) return { kind: "routine", title: "Routine changes" };
  const parts = file.split("/");
  return { kind: "main", title: parts.length > 2 ? parts.slice(0, 2).join("/") : parts.length === 2 ? parts[0] : file };
}

function chapter(key: string, c: Omit<ReviewChapter, "hunks"> & { hunks: ReviewHunk[] }): Chapter {
  const linked = c.hunks.map((h) => h.moment).filter((m): m is number => m != null);
  return {
    key,
    title: c.title,
    why: c.why,
    kind: c.kind,
    hunks: c.hunks,
    cites: c.cites,
    add: c.hunks.reduce((n, h) => n + h.add, 0),
    del: c.hunks.reduce((n, h) => n + h.del, 0),
    firstMoment: linked.length ? Math.min(...linked) : null,
  };
}

const KIND_ORDER: Record<ReviewChapter["kind"], number> = { main: 0, tests: 1, routine: 2 };

/** The chapters in story order: the story's own order for its main chapters,
 *  then tests, then routine. Without a story, folders by size. A story
 *  written for an older head still groups the hunks it knows by file. */
export function chaptersOf(data: Pick<ReviewData, "hunks" | "story">): Chapter[] {
  const byId = new Map(data.hunks.map((h) => [h.id, h]));
  const placed = new Set<string>();
  const out: Chapter[] = [];
  const story = data.story;
  if (story) {
    // Hunk ids move with the head, so a stale story is matched by file too.
    const fileChapter = new Map<string, number>();
    story.chapters.forEach((c, n) => c.hunks.forEach((id) => {
      const h = byId.get(id);
      if (h && !fileChapter.has(h.file)) fileChapter.set(h.file, n);
    }));
    const groups: ReviewHunk[][] = story.chapters.map(() => []);
    story.chapters.forEach((c, n) => c.hunks.forEach((id) => {
      const h = byId.get(id);
      if (h && !placed.has(id)) { placed.add(id); groups[n].push(h); }
    }));
    for (const h of data.hunks) {
      const n = fileChapter.get(h.file);
      if (n !== undefined && !placed.has(h.id)) { placed.add(h.id); groups[n].push(h); }
    }
    story.chapters.forEach((c, n) => {
      if (groups[n].length) out.push(chapter(`c${n}`, { ...c, hunks: groups[n].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))) }));
    });
  }
  const rest = data.hunks.filter((h) => !placed.has(h.id));
  if (rest.length) {
    const areas = new Map<string, { kind: ReviewChapter["kind"]; title: string; hunks: ReviewHunk[] }>();
    for (const h of rest) {
      const a = story ? (TESTS.test(h.file) ? areaOf(h.file) : ROUTINE.test(h.file) ? areaOf(h.file) : { kind: "main" as const, title: "Other changes" }) : areaOf(h.file);
      const key = `${a.kind}:${a.title}`;
      if (!areas.has(key)) areas.set(key, { ...a, hunks: [] });
      areas.get(key)!.hunks.push(h);
    }
    const extra = [...areas.entries()].map(([key, a]) => chapter(`a:${key}`, { title: a.title, why: "", kind: a.kind, hunks: a.hunks, cites: [] }));
    if (!story) extra.sort((a, b) => b.add + b.del - (a.add + a.del));
    out.push(...extra);
  }
  // Stable: main chapters keep their order, tests and routine go last.
  return out.map((c, n) => ({ c, n })).sort((a, b) => KIND_ORDER[a.c.kind] - KIND_ORDER[b.c.kind] || a.n - b.n).map(({ c }) => c);
}

/** The same chapters in the order the work happened. */
export function buildOrder(chapters: Chapter[]): Chapter[] {
  return [...chapters].sort((a, b) => (a.firstMoment ?? Infinity) - (b.firstMoment ?? Infinity));
}

export const REVIEW_MARK = "Review of PR #";

export const AFTER_REVIEW = "after";
export const EARLIER = "earlier";

/** Which timeline group each moment is under: a chapter key, `after` for
 *  everything from the first message the review page sent, or `earlier`. A
 *  moment that wrote code goes with that code; a message, answer or commit
 *  with the next step that did; an attempt with the chapter of its file. */
export function groupMoments(moments: ReviewMoment[], chapters: Chapter[]): Map<number, string> {
  const ofHunk = new Map<string, string>();
  for (const c of chapters) for (const h of c.hunks) ofHunk.set(h.id, c.key);
  const ofFile = new Map<string, string>();
  for (const c of chapters) for (const h of c.hunks) if (!ofFile.has(h.file)) ofFile.set(h.file, c.key);
  const cited = new Map<number, string>();
  for (const c of chapters) for (const id of c.cites) if (!cited.has(id)) cited.set(id, c.key);
  const out = new Map<number, string>();
  const afterFrom = moments.find((m) => m.kind === "you" && m.text?.startsWith(REVIEW_MARK))?.id ?? Infinity;
  let pending: number[] = [];
  let last: string | null = null;
  for (const m of moments) {
    if (m.id >= afterFrom) { out.set(m.id, AFTER_REVIEW); continue; }
    let key = cited.get(m.id) ?? m.hunks?.map((id) => ofHunk.get(id)).find(Boolean) ?? (m.kind === "attempt" && m.file ? ofFile.get(m.file) : undefined);
    if (!key && m.kind === "commit") key = last ?? undefined;
    if (key) {
      for (const p of pending) out.set(p, key);
      pending = [];
      out.set(m.id, key);
      last = key;
    } else pending.push(m.id);
  }
  for (const p of pending) out.set(p, last ?? EARLIER);
  return out;
}

/** The moments worth a row: the owner's messages, commits, thrown-away
 *  attempts, anything a chapter cites, and everything after the review began. */
export function shownMoment(m: ReviewMoment, cited: Set<number>, group: string | undefined): boolean {
  if (cited.has(m.id)) return true;
  if (group === AFTER_REVIEW) return m.kind !== "edit" && m.kind !== "test";
  return m.kind === "you" || m.kind === "commit" || m.kind === "attempt";
}

/** A timeline row's label: a few words, or what the review page sent. */
export function momentLabel(m: Pick<ReviewMoment, "kind" | "label" | "text">): string {
  const text = m.text ?? m.label;
  if (m.kind === "you" && text.startsWith(REVIEW_MARK)) return /^[^\n]*, comments:/.test(text) ? "Your comments" : "Your question";
  if (m.kind === "agent") return shortLabel(m.label, 5);
  return shortLabel(m.label);
}

/** A short label: the first few words, for a timeline row. */
export function shortLabel(text: string, words = 4): string {
  const flat = text.replace(/^\s*(Review of PR #\d+[^:]*:\s*)/, "").replace(/\s+/g, " ").trim();
  const parts = flat.split(" ");
  return parts.length <= words ? flat : `${parts.slice(0, words).join(" ")}…`;
}

export interface ReviewTarget {
  chapter: string;
  file?: string;
  line?: number;
  code?: string;
}

function where(t: ReviewTarget): string {
  if (!t.file) return `"${t.chapter}"`;
  return `\`${t.file}\`${t.line ? ` line ${t.line}` : ""} ("${t.chapter}")`;
}

/** The prompt for Ask why. The session wrote the code, so it can say why. */
export function questionPrompt(pr: number, t: ReviewTarget, question: string): string {
  const code = t.code ? `\n\n\`\`\`\n${t.code}\n\`\`\`` : "";
  const q = question.trim() || "Why this change?";
  return `${REVIEW_MARK}${pr}, a question on ${where(t)}:${code}\n\n${q}\n\nAnswer in at most two short sentences. Change nothing.`;
}

/** The prompt for one or more review comments, sent together. */
export function commentPrompt(pr: number, comments: { target: ReviewTarget; text: string }[]): string {
  const list = comments.map((c, n) => {
    const code = c.target.code ? `\n   \`${c.target.code.trim()}\`` : "";
    return `${n + 1}. ${where(c.target)}:${code}\n   ${c.text.trim()}`;
  });
  return `${REVIEW_MARK}${pr}, comments:\n\n${list.join("\n")}\n\nAddress them, commit and push, then reply in at most two short sentences.`;
}

/** The session's answer to a message the review page sent: the first
 *  assistant text after that message, or nothing yet. */
export function replyTo(items: Item[], sent: string): { state: "unsent" | "waiting" | "answered"; text?: string } {
  let at = -1;
  for (let n = items.length - 1; n >= 0; n--) {
    const it = items[n];
    if (it.kind === "user" && it.text === sent) { at = n; break; }
  }
  if (at < 0) return { state: "unsent" };
  for (let n = at + 1; n < items.length; n++) {
    const it = items[n];
    if (it.kind === "user") break;
    if (it.kind === "assistant" && !it.streaming && it.text.trim()) return { state: "answered", text: it.text.trim() };
  }
  return { state: "waiting" };
}

export interface Rollup {
  checks: "passed" | "failed" | "running" | "none";
  failed: string[];
  open: number;
}

export function rollup(data: Pick<ReviewData, "pr">): Rollup {
  const checks = data.pr.checks ?? [];
  const failed = checks.filter((c) => c.result === "failed").map((c) => c.name);
  const running = checks.some((c) => c.result === "running");
  return {
    checks: !checks.length ? "none" : failed.length ? "failed" : running ? "running" : "passed",
    failed,
    open: (data.pr.threads ?? []).filter((t) => !t.resolved).length,
  };
}

/** A time for a timeline row: "7:42 PM". */
export function clock(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
