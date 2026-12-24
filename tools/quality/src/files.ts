import { closeSync, lstatSync, openSync, readSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "../../..");

export type Language = "rust" | "swift" | "bash" | "yaml" | "toml" | "ts" | "tsx" | "css" | "html" | "xml" | "dockerfile" | "ignore";

const BY_EXTENSION: Record<string, Language> = {
  rs: "rust",
  swift: "swift",
  sh: "bash",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ts: "ts",
  mts: "ts",
  js: "tsx",
  mjs: "tsx",
  cjs: "tsx",
  jsx: "tsx",
  tsx: "tsx",
  css: "css",
  html: "html",
  xml: "xml",
  plist: "xml",
  svg: "xml",
  xcprivacy: "xml",
  entitlements: "xml",
};

const BY_NAME: Record<string, Language> = {
  Dockerfile: "dockerfile",
  ".gitignore": "ignore",
  ".dockerignore": "ignore",
  ".gitattributes": "ignore",
};

export function languageOf(path: string, firstLine: string): Language | null {
  const name = path.split("/").at(-1) ?? path;
  if (BY_NAME[name]) return BY_NAME[name];
  const dot = name.lastIndexOf(".");
  if (dot > 0) return BY_EXTENSION[name.slice(dot + 1)] ?? null;
  if (!firstLine.startsWith("#!")) return null;
  if (/\b(bun|node|deno)\b/.test(firstLine)) return "tsx";
  if (/\b(ba|z)?sh\b/.test(firstLine)) return "bash";
  return null;
}

export function firstLineOf(path: string): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(200);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, read).split("\n")[0];
  } finally {
    closeSync(fd);
  }
}

function gitLines(args: string[]): string[] {
  const run = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString().trim()}`);
  return run.stdout.toString().split("\0").filter(Boolean);
}

export const trackedFiles = () =>
  gitLines(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).filter((path) => {
    const entry = lstatSync(join(ROOT, path), { throwIfNoEntry: false });
    return entry?.isFile() && entry.size > 0;
  });
