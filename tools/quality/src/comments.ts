import bash from "@ast-grep/lang-bash";
import rust from "@ast-grep/lang-rust";
import swift from "@ast-grep/lang-swift";
import toml from "@ast-grep/lang-toml";
import yaml from "@ast-grep/lang-yaml";
import { Lang, parse, registerDynamicLanguage, type SgNode } from "@ast-grep/napi";
import type { Language } from "./files";

registerDynamicLanguage({ rust, swift, bash, yaml, toml } as unknown as Parameters<typeof registerDynamicLanguage>[0]);

export interface Span {
  start: number;
  end: number;
}

const GRAMMAR: Partial<Record<Language, Lang | string>> = {
  rust: "rust",
  swift: "swift",
  bash: "bash",
  yaml: "yaml",
  toml: "toml",
  ts: Lang.TypeScript,
  tsx: Lang.Tsx,
  css: Lang.Css,
  html: Lang.Html,
};

const COMMENT_KINDS: Partial<Record<Language, string[]>> = {
  rust: ["line_comment", "block_comment"],
  swift: ["comment", "multiline_comment"],
};

const kindsOf = (language: Language) => COMMENT_KINDS[language] ?? ["comment"];

const nodesOf = (root: SgNode, kinds: string[]): SgNode[] =>
  root.findAll({ rule: { any: kinds.map((kind) => ({ kind })) } } as unknown as Parameters<SgNode["findAll"]>[0]);

export const parseSource = (language: Language, source: string): SgNode => parse(GRAMMAR[language] as Lang, source).root();

const spanOf = (node: SgNode): Span => ({ start: node.range().start.index, end: node.range().end.index });

const shifted = (spans: Span[], by: number): Span[] => spans.map((span) => ({ start: span.start + by, end: span.end + by }));

function wholeLines(source: string): Span[] {
  const spans: Span[] = [];
  let at = 0;
  for (const line of source.split("\n")) {
    if (/^\s*#/.test(line) && !(at === 0 && line.startsWith("#!"))) spans.push({ start: at, end: at + line.length });
    at += line.length + 1;
  }
  return spans;
}

const markup = (source: string): Span[] =>
  [...source.matchAll(/<!--[\s\S]*?-->/g)].map((match) => ({ start: match.index, end: match.index + match[0].length }));

function emptyJsxAround(comment: SgNode): SgNode | null {
  const parent = comment.parent();
  if (!parent || String(parent.kind()) !== "jsx_expression") return null;
  const inner = parent.children().filter((child) => child.text() !== "{" && child.text() !== "}");
  return inner.every((child) => String(child.kind()) === "comment") ? parent : null;
}

function embeddedHtml(node: SgNode): Span[] {
  const parent = node.parent();
  const start = spanOf(node).start;
  if (String(parent?.kind()) === "style_element") return shifted(findComments("css", node.text()), start);
  const tag = parent?.children()[0]?.text() ?? "";
  if (/type="(?!module|text\/javascript|text\/babel)/.test(tag)) return [];
  return shifted(findComments("tsx", node.text()), start);
}

function embeddedShell(node: SgNode): Span[] {
  let pair = node.parent();
  while (pair && String(pair.kind()) !== "block_mapping_pair") pair = pair.parent();
  const text = node.text();
  const header = text.indexOf("\n") + 1;
  if (!pair?.text().startsWith("run:") || header === 0) return [];
  return shifted(findComments("bash", text.slice(header)), spanOf(node).start + header);
}

export function findComments(language: Language, source: string): Span[] {
  if (language === "dockerfile" || language === "ignore") return wholeLines(source);
  if (language === "xml") return markup(source);
  const root = parseSource(language, source);
  const found = new Map<number, Span>();
  for (const node of nodesOf(root, kindsOf(language))) {
    const span = spanOf(emptyJsxAround(node) ?? node);
    const text = source.slice(span.start, span.end).trimEnd();
    if (span.start === 0 && text.startsWith("#!")) continue;
    found.set(span.start, { start: span.start, end: span.start + text.length });
  }
  const nested =
    language === "html" ? nodesOf(root, ["raw_text"]).flatMap(embeddedHtml) : language === "yaml" ? nodesOf(root, ["block_scalar"]).flatMap(embeddedShell) : [];
  for (const span of nested) found.set(span.start, span);
  return [...found.values()].sort((a, b) => a.start - b.start);
}

export const lineOf = (source: string, at: number): number => source.slice(0, at).split("\n").length;

const isBlank = (line: string | undefined) => line !== undefined && line.trim() === "";

export function stripComments(language: Language, source: string): string {
  const spans = findComments(language, source);
  if (spans.length === 0) return source;
  const out: string[] = [];
  let at = 0;
  let next = 0;
  let removedAbove = false;
  for (const line of source.split("\n")) {
    const end = at + line.length;
    let kept = "";
    let from = at;
    let touched = false;
    while (next < spans.length && spans[next].start <= end) {
      const span = spans[next];
      if (span.start === end && span.start !== span.end && line.length > 0) break;
      touched = true;
      kept += source.slice(from, Math.max(from, span.start));
      from = Math.min(span.end, end);
      if (span.end > end) break;
      if (/\w$/.test(kept) && /^\w/.test(source.slice(from, end))) kept += " ";
      if (/\s$/.test(kept) && /^\s/.test(source.slice(from, end))) kept = kept.trimEnd();
      next += 1;
    }
    kept += source.slice(from, end);
    at = end + 1;
    if (touched) {
      kept = kept.trimEnd();
      if (kept.trim() === "") {
        removedAbove = true;
        continue;
      }
    }
    if (removedAbove && isBlank(kept) && (out.length === 0 || isBlank(out.at(-1)) || /[{([]$/.test(out.at(-1) ?? ""))) continue;
    if (removedAbove && /^\s*[})\]]/.test(kept)) while (isBlank(out.at(-1))) out.pop();
    removedAbove = removedAbove && isBlank(kept);
    out.push(kept);
  }
  const text = out.join("\n");
  return source.endsWith("\n") ? `${text.trimEnd()}\n` : text;
}

export function tokensOf(language: Language, source: string): string[] {
  if (language === "dockerfile" || language === "ignore")
    return source
      .split("\n")
      .filter((line, index) => line.trim() !== "" && (!/^\s*#/.test(line) || (index === 0 && line.startsWith("#!"))))
      .map((line) => line.trimEnd());
  if (language === "xml")
    return source
      .replace(/<!--[\s\S]*?-->/g, "")
      .split(/\s+/)
      .filter(Boolean);
  const blanked = [...findComments(language, source)]
    .reverse()
    .reduce((text, span) => text.slice(0, span.start) + text.slice(span.start, span.end).replace(/[^\n]/g, " ") + text.slice(span.end), source);
  if (language === "yaml")
    return blanked
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean);
  const tokens: string[] = [];
  const visit = (node: SgNode) => {
    const children = node.children();
    if (children.length > 0) {
      for (const child of children) visit(child);
      return;
    }
    const text = node.text();
    const kind = String(node.kind());
    const normal = kind === "jsx_text" || kind === "raw_text" ? text.split(/\s+/).filter(Boolean).join(" ") : text;
    if (normal.trim() !== "") tokens.push(normal);
  };
  visit(parseSource(language, blanked));
  return tokens;
}
