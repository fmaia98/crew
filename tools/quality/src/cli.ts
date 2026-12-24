import { join, relative } from "node:path";
import { findComments, lineOf, stripComments, tokensOf } from "./comments";
import { firstLineOf, languageOf, ROOT, trackedFiles } from "./files";
import { checkLayers } from "./layers";
import { checkModules } from "./modules";
import { checkPackages, type Manifest, packageOf } from "./packages";

export interface Problem {
  file: string;
  line: number;
  rule: string;
  message: string;
}

async function comments(paths: string[], fix: boolean): Promise<Problem[]> {
  const problems: Problem[] = [];
  let changed = 0;
  for (const file of paths) {
    const path = join(ROOT, file);
    const language = languageOf(file, firstLineOf(path));
    if (!language) continue;
    const source = await Bun.file(path).text();
    const spans = findComments(language, source);
    if (spans.length === 0) continue;
    if (!fix) {
      for (const span of spans)
        problems.push({ file, line: lineOf(source, span.start), rule: "no-comments", message: source.slice(span.start, span.end).split("\n")[0].slice(0, 80) });
      continue;
    }
    const stripped = stripComments(language, source);
    if (tokensOf(language, stripped).join("\0") !== tokensOf(language, source).join("\0") || findComments(language, stripped).length > 0) {
      problems.push({ file, line: 1, rule: "no-comments", message: "removing the comments would change the code; edit this file by hand" });
      continue;
    }
    await Bun.write(path, stripped);
    changed += 1;
  }
  if (fix) console.log(`comments: rewrote ${changed} files`);
  return problems;
}

async function backend(): Promise<Problem[]> {
  const crate = "apps/daemon";
  const prefix = `${crate}/src/`;
  const sources: Record<string, string> = {};
  for (const path of trackedFiles().filter((path) => path.startsWith(prefix) && path.endsWith(".rs")))
    sources[path.slice(prefix.length)] = await Bun.file(join(ROOT, path)).text();
  const manifest = Bun.TOML.parse(await Bun.file(join(ROOT, crate, "Cargo.toml")).text()) as { dependencies: Record<string, unknown> };
  const dependencies = Object.keys(manifest.dependencies).map((name) => name.replaceAll("-", "_"));
  const edges = await Bun.file(join(ROOT, crate, "modules.json")).json();
  return checkModules(sources, { edges, dependencies }).map(({ file, needle, rule, message }) => {
    const source = sources[file];
    return {
      file: source === undefined ? `${crate}/${file}` : prefix + file,
      line: source ? lineOf(source, Math.max(0, source.indexOf(needle))) : 1,
      rule,
      message,
    };
  });
}

async function ui(): Promise<Problem[]> {
  const sources = new Map<string, string>();
  for (const file of trackedFiles())
    if (file.startsWith("apps/web/src/")) sources.set(file.slice("apps/web/src/".length), await Bun.file(join(ROOT, file)).text());
  return checkLayers(sources).map((problem) => ({ ...problem, file: `apps/web/src/${problem.file}` }));
}

async function packages(): Promise<Problem[]> {
  const files = trackedFiles();
  const manifests = new Map<string, Manifest>();
  const sources = new Map<string, string>();
  for (const file of files) {
    const folder = packageOf(file);
    if (!folder) continue;
    const path = join(ROOT, file);
    if (file === `${folder}/package.json`) manifests.set(folder, await Bun.file(path).json());
    else if (["ts", "tsx"].includes(languageOf(file, firstLineOf(path)) ?? "")) sources.set(file, await Bun.file(path).text());
  }
  return checkPackages({ files, manifests, sources });
}

const [command = "all", ...rest] = process.argv.slice(2);
if (!["comments", "backend", "ui", "packages", "all"].includes(command)) {
  console.error("usage: bun tools/quality/src/cli.ts [comments [--fix] [file...] | backend | ui | packages | all]");
  process.exit(2);
}
const fix = rest.includes("--fix");
const named = rest.filter((arg) => !arg.startsWith("--")).map((arg) => relative(ROOT, join(process.cwd(), arg)));
const files = named.length > 0 ? named : trackedFiles();

const problems: Problem[] = [];
if (command === "comments" || command === "all") problems.push(...(await comments(files, fix)));
if (command === "backend" || command === "all") problems.push(...(await backend()));
if (command === "ui" || command === "all") problems.push(...(await ui()));
if (command === "packages" || command === "all") problems.push(...(await packages()));

for (const problem of problems) console.error(`${problem.file}:${problem.line} [${problem.rule}] ${problem.message}`);
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
