import { readFileSync } from "node:fs";
import { type Args, git, mergeBase, REPO, str } from "./common";
import { isUiPath } from "./evidence";
import type { Problem, Result } from "./out";

type Phase = "before" | "after";
type Viewport = "mobile" | "desktop";

export interface Visual {
  url: string;
  phases: Phase[];
  viewports: Viewport[];
}

export interface PrForVisuals {
  body: string;
  files: string[];
  branch: string;
}

const HOW =
  "make them with `tools/verify/yv shot|drive|annotate` (screens) or `tools/verify/yv term` (command output), then `tools/verify/yv assets push <file>...`; from a fork, drag the files into the PR description instead";
const RELEASE_FILES = /^(CHANGELOG\.md|Cargo\.lock|apps\/daemon\/Cargo\.toml|apps\/desktop\/src-tauri\/(Cargo\.toml|tauri\.conf\.json))$/;
const PHASES: [Phase, RegExp][] = [
  ["before", /(^|[^a-z])(before|base|annotated)([^a-z]|$)/i],
  ["after", /(^|[^a-z])(after|head|annotated)([^a-z]|$)/i],
];
const VIEWPORTS: [Viewport, RegExp][] = [
  ["mobile", /mobile|390/i],
  ["desktop", /desktop|1440/i],
];

const MEDIA = /\.(png|jpe?g|gif|webp|webm|mp4|mov)$/i;

export function isEvidenceUrl(url: string, repo = REPO): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const { protocol, hostname, pathname } = parsed;
  if (protocol !== "https:") return false;
  if (hostname === "github.com") return /^\/user-attachments\/assets\/[\w-]+$/.test(pathname);
  if (hostname === "raw.githubusercontent.com") return pathname.toLowerCase().startsWith(`/${repo}/`.toLowerCase()) && MEDIA.test(pathname);
  return false;
}

const visible = (body: string) =>
  body
    .replace(/<!--[\s\S]*?(-->|$)/g, "")
    .replace(/^(```|~~~)[\s\S]*?^\1/gm, "")
    .replace(/`[^`\n]*`/g, "");

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|");

function named<T>(own: string, around: string[], options: [T, RegExp][]): T[] {
  const hits = (text: string) => options.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
  const mine = hits(own);
  return mine.length > 0 ? mine : (around.map(hits).find((found) => found.length === 1) ?? []);
}

function linksIn(text: string): { url: string; label: string }[] {
  const markdown = [...text.matchAll(/!?\[([^\]]*)\]\(\s*<?([^\s)>]+)>?[^)]*\)/g)].map((match) => ({ url: match[2], label: match[1] }));
  const tags = [...text.matchAll(/<(?:img|video|source)\b[^>]*>/gi)].map(([tag]) => ({
    url: /\bsrc=["']([^"']+)/i.exec(tag)?.[1] ?? "",
    label: /\balt=["']([^"']+)/i.exec(tag)?.[1] ?? "",
  }));
  const bare = [...text.matchAll(/(?<![("'<])https:\/\/github\.com\/user-attachments\/assets\/[\w-]+/g)].map(([url]) => ({ url, label: text }));
  return [...markdown, ...tags, ...bare];
}

export function visualsIn(body: string): Visual[] {
  const found = new Map<string, Visual>();
  let heading = "";
  let header: string[] = [];
  let previous = "";
  for (const line of visible(body).split("\n")) {
    const isRow = line.includes("|");
    if (/^#{1,6}\s/.test(line)) heading = line;
    if (!isRow) header = [];
    else if (/^[\s:|-]+$/.test(line)) header = cells(previous);
    const row = isRow ? cells(line) : [line];
    row.forEach((cell, column) => {
      for (const { url, label } of linksIn(cell)) {
        if (!isEvidenceUrl(url) || found.has(url)) continue;
        const own = `${label} ${url.split("/").at(-1)}`;
        const around = [header[column] ?? "", column > 0 && linksIn(row[0]).length === 0 ? row[0] : "", heading];
        found.set(url, { url, phases: named(own, around, PHASES), viewports: named(own, around, VIEWPORTS) });
      }
    });
    previous = line;
  }
  return [...found.values()];
}

export const isRelease = (pr: PrForVisuals) =>
  /^release\/\d+\.\d+\.\d+$/.test(pr.branch) && pr.files.length > 0 && pr.files.every((file) => RELEASE_FILES.test(file));

export function visualProblems(pr: PrForVisuals): Problem[] {
  if (isRelease(pr)) return [];
  const visuals = visualsIn(pr.body);
  if (visuals.length === 0)
    return [
      { code: "no-visual-evidence", msg: "the PR body shows no image or video from verify-assets or a GitHub upload", hint: `every PR needs one: ${HOW}` },
    ];
  if (!pr.files.some(isUiPath)) return [];
  const missing = VIEWPORTS.flatMap(([viewport]) =>
    PHASES.filter(([phase]) => !visuals.some((visual) => visual.viewports.includes(viewport) && visual.phases.includes(phase))).map(
      ([phase]) => `${phase} (${viewport})`,
    ),
  );
  if (missing.length === 0) return [];
  return [
    {
      code: "missing-before-after",
      msg: `the PR changes apps/web/ but its body has no screenshot labelled ${missing.join(", ")}`,
      hint: `say before/after and mobile/desktop in the alt text, file name or table; ${HOW}`,
    },
  ];
}

async function unreachable(visuals: Visual[]): Promise<Problem[]> {
  const problems = await Promise.all(
    visuals.map(async ({ url }): Promise<Problem | null> => {
      const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(20000) }).catch(() => null);
      return response?.status === 404 ? { code: "visual-not-found", msg: `${url} does not exist`, hint: "push it with `tools/verify/yv assets push`" } : null;
    }),
  );
  return problems.filter((problem) => problem !== null);
}

export async function checkVisuals(pr: PrForVisuals): Promise<Result> {
  const visuals = visualsIn(pr.body);
  const problems = [...visualProblems(pr), ...(await unreachable(visuals))];
  return { ok: problems.length === 0, visuals: visuals.map(({ url }) => url), exempt: isRelease(pr) ? "release PR" : undefined, problems };
}

export function draftFrom(a: Args): PrForVisuals {
  const base = str(a, "base") ?? mergeBase("HEAD");
  return {
    body: readFileSync(str(a, "body-file")!, "utf8"),
    files: git(["diff", "--name-only", base, "HEAD"]).out.split("\n").filter(Boolean),
    branch: git(["branch", "--show-current"]).out.trim(),
  };
}
