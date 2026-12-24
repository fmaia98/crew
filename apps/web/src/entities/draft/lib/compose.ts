import type { Attachment } from "@/shared/api";

export interface Snippet {
  label: string;
  text: string;
}

export interface Quote {
  text: string;
  note?: string;
  range?: Range;
}

export interface Addition {
  text?: string;
  attachments?: Attachment[];
  quotes?: Quote[];
  snippets?: Snippet[];
  focusQuote?: boolean;
}

type Listener = (added: Addition) => void;

const listeners = new Map<string, Set<Listener>>();

export function onAppend(sessionId: string, listener: Listener): () => void {
  let set = listeners.get(sessionId);
  if (!set) {
    set = new Set();
    listeners.set(sessionId, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(sessionId);
  };
}

function add(sessionId: string, added: Addition) {
  listeners.get(sessionId)?.forEach((listener) => listener(added));
}

export function appendToComposer(sessionId: string, text: string) {
  add(sessionId, { text });
}

export function snippetInComposer(sessionId: string, label: string, text: string) {
  const body = text.slice(0, SELECTION_CAP).replace(/\n+$/, "");
  if (body.trim()) add(sessionId, { snippets: [{ label, text: body }] });
}

export function quoteInComposer(sessionId: string, selection: string, range?: Range) {
  const quote = cleanQuote(selection);
  if (quote) add(sessionId, { quotes: [{ text: quote, range }], focusQuote: true });
}

export function returnToComposer(sessionId: string, message: string, attachments: Attachment[] = []) {
  const { quotes, text } = splitQuotes(message);
  add(sessionId, { ...(quotes.length ? { quotes, text } : { text }), ...(attachments.length ? { attachments } : {}) });
}

export const SELECTION_CAP = 20_000;

export function cleanQuote(selection: string): string {
  const body = selection
    .slice(0, SELECTION_CAP)
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*\n|\s+$/g, "")
    .replace(/\n{3,}/g, "\n\n");
  return body.trim() ? body : "";
}

function blockquote(quote: string): string {
  return quote
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}

export const COMMENTS_HEADER = "Comments on parts of your answers:";
const INDENT = "   ";

function commentItem(q: Quote, n: number): string {
  const quote = blockquote(q.text).split("\n");
  const note = (q.note ?? "").trim().replace(/^>/, "\\>");
  const lines = [
    `${n}. ${quote[0]}`,
    ...quote.slice(1).map((l) => INDENT + l),
    ...(note ? note.split("\n").map((l) => (l ? INDENT + l : "")) : [`${INDENT}(no comment on this part)`]),
  ];
  return lines.join("\n");
}

export function withQuotes(quotes: (string | Quote)[], text: string, snippets: Snippet[] = []): string {
  const list = quotes.map((q) => (typeof q === "string" ? { text: q } : q));
  const commented = list.some((q) => q.note?.trim());
  const head = commented ? [`${COMMENTS_HEADER}\n\n${list.map((q, i) => commentItem(q, i + 1)).join("\n\n")}`] : list.map((q) => blockquote(q.text));
  return [...head, ...snippets.map(snippetBlock), ...(text ? [text] : [])].join("\n\n");
}

export function splitComments(message: string): { quotes: Quote[]; text: string } | null {
  const lines = message.split("\n");
  if (lines[0] !== COMMENTS_HEADER) return null;
  const quotes: Quote[] = [];
  let i = 1;
  const skipBlank = () => {
    while (i < lines.length && lines[i] === "") i++;
  };
  skipBlank();
  for (;;) {
    const m = /^\d+\. >(?: (.*))?$/.exec(lines[i] ?? "");
    if (!m) break;
    const quote = [m[1] ?? ""];
    const note: string[] = [];
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (line === "") {
        let j = i;
        while (j < lines.length && lines[j] === "") j++;
        if (j >= lines.length || !lines[j].startsWith(INDENT)) break;
        (note.length ? note : quote).push(...lines.slice(i, j).map(() => ""));
        i = j;
        continue;
      }
      if (!line.startsWith(INDENT)) break;
      const body = line.slice(INDENT.length);
      if (!note.length && QUOTE_LINE.test(body)) quote.push(unquote(body));
      else note.push(body);
      i++;
    }
    const comment = note.join("\n").trim().replace(/^\\>/, ">");
    quotes.push({ text: quote.join("\n"), ...(comment && comment !== "(no comment on this part)" ? { note: comment } : {}) });
    skipBlank();
  }
  if (!quotes.length) return null;
  return { quotes, text: lines.slice(i).join("\n") };
}

export const lineCount = (text: string) => text.split("\n").length;

export function snippetBlock(s: Snippet): string {
  const longest = Math.max(0, ...(s.text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const lines = lineCount(s.text);
  return `${s.label}, ${lines === 1 ? "1 line" : `${lines} lines`}:\n${fence}text\n${s.text}\n${fence}`;
}

const QUOTE_LINE = /^>/;
const unquote = (line: string) => line.replace(/^> ?/, "");

export function splitQuotes(message: string): { quotes: Quote[]; text: string } {
  const commented = splitComments(message);
  if (commented) return commented;
  const lines = message.split("\n");
  const quotes: Quote[] = [];
  let i = 0;
  while (i < lines.length && QUOTE_LINE.test(lines[i])) {
    let j = i;
    while (j < lines.length && QUOTE_LINE.test(lines[j])) j++;
    if (j < lines.length && lines[j] !== "") break;
    const quote = lines.slice(i, j).map(unquote).join("\n");
    if (quote.trim()) quotes.push({ text: quote });
    i = j + 1;
  }
  if (quotes.length === 0) return { quotes: [], text: message };
  return { quotes, text: lines.slice(i).join("\n") };
}

export interface QuoteSegment {
  quote: boolean;
  text: string;
}

export function quoteSegments(message: string): QuoteSegment[] {
  const out: QuoteSegment[] = [];
  let fenced = false;
  let run: string[] = [];
  let quoting = false;
  const flush = () => {
    const text = quoting ? run.join("\n") : run.join("\n").replace(/^\n+|\n+$/g, "");
    if (quoting || text) out.push({ quote: quoting, text });
    run = [];
  };
  for (const line of message.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const quote = !fenced && QUOTE_LINE.test(line);
    if (quote !== quoting && run.length) flush();
    quoting = quote;
    run.push(quote ? unquote(line) : line);
  }
  if (run.length) flush();
  if (!out.some((s) => s.quote)) return [{ quote: false, text: message }];
  return out;
}

export interface FenceSegment {
  code: boolean;
  text: string;
}

export function fenceSegments(message: string): FenceSegment[] {
  const lines = message.split("\n");
  const out: FenceSegment[] = [];
  let text: string[] = [];
  const flushText = () => {
    const t = text.join("\n").replace(/^\n+|\n+$/g, "");
    if (t) out.push({ code: false, text: t });
    text = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})[^`]*$/.exec(lines[i]);
    const end = open ? lines.findIndex((l, j) => j > i && new RegExp(`^\`{${open[1].length},}\\s*$`).test(l)) : -1;
    if (!open || end < 0) {
      text.push(lines[i]);
      continue;
    }
    flushText();
    out.push({ code: true, text: lines.slice(i + 1, end).join("\n") });
    i = end;
  }
  flushText();
  if (!out.some((s) => s.code)) return [{ code: false, text: message }];
  return out;
}

const drafts = new Map<string, unknown>();

export function keepDraft<D>(sessionId: string, draft: D | null) {
  if (draft) drafts.set(sessionId, draft);
  else drafts.delete(sessionId);
}

export function draftOf<D>(sessionId: string | undefined): D | undefined {
  return sessionId === undefined ? undefined : (drafts.get(sessionId) as D | undefined);
}
