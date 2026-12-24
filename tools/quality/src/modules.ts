import type { SgNode } from "@ast-grep/napi";
import { parseSource } from "./comments";

export const LAYERS = ["domain", "infra", "application"] as const;
type Layer = (typeof LAYERS)[number];

export const KERNEL = ["shared", "platform"];
export const COMPOSITION = ["app", "transport"];

const PURE_CRATES = new Set(["anyhow", "base64", "chrono", "jsonc_parser", "serde", "serde_json"]);
const PURE_ITEMS = new Set(["reqwest::Url", "sysinfo::Pid"]);
const EFFECTFUL_STD = /^std::(fs|process|net|env|thread|os)\b|^std::time::(Instant|SystemTime)\b/;
const CLOCK = /^(Utc|Local)::now$|^chrono::(Utc|Local)::now$/;
const DISK_METHODS = new Set(["exists", "is_file", "is_dir", "is_symlink", "metadata", "symlink_metadata", "canonicalize", "read_dir", "read_link"]);

export interface Reference {
  path: string[];
  inTest: boolean;
}

export interface Violation {
  file: string;
  needle: string;
  rule: string;
  message: string;
}

export interface Config {
  edges: Record<string, string[]>;
  dependencies: string[];
}

export function modulePathOf(file: string): string[] {
  const parts = file.replace(/\.rs$/, "").split("/");
  return parts.at(-1) === "mod" || parts.join("/") === "main" ? parts.slice(0, -1) : parts;
}

const isWord = (token: string | undefined) => !!token && /^(r#)?[A-Za-z_]\w*$/.test(token);

function readTree(tokens: string[], at: number, prefix: string[], out: string[][]): number {
  let path = prefix;
  let i = at;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === "{") {
      i += 1;
      while (i < tokens.length && tokens[i] !== "}") {
        i = readTree(tokens, i, path, out);
        if (tokens[i] === ",") i += 1;
      }
      return i + 1;
    }
    if (!isWord(token) && token !== "*") break;
    path = [...path, token];
    i += 1;
    if (tokens[i] !== "::") break;
    i += 1;
    if (tokens[i] !== "{" && tokens[i] !== "*" && !isWord(tokens[i])) break;
  }
  out.push(path[path.length - 1] === "self" && path.length > 1 ? path.slice(0, -1) : path);
  if (tokens[i] === "as") i += 2;
  return i;
}

function absolute(path: string[], here: string[]): string[] {
  if (path[0] !== "self" && path[0] !== "super") return path;
  const base = [...here];
  let i = 0;
  while (path[i] === "self" || path[i] === "super") {
    if (path[i] === "super") base.pop();
    i += 1;
  }
  return ["crate", ...base, ...path.slice(i)];
}

const LITERALS = new Set(["string_literal", "raw_string_literal", "char_literal"]);

function codeTokens(source: string): string[] {
  const tokens: string[] = [];
  const visit = (node: SgNode) => {
    const kind = String(node.kind());
    if (kind.endsWith("_comment")) return;
    const children = LITERALS.has(kind) ? [] : node.children();
    if (children.length === 0) tokens.push(node.text());
    for (const child of children) visit(child);
  };
  visit(parseSource("rust", source));
  return tokens;
}

export function referencesIn(source: string, file: string): Reference[] {
  const tokens = codeTokens(source).flatMap((token) => {
    const quoted = /^"((?:crate|super|self)(?:::\w+)+)"$/.exec(token);
    return quoted ? quoted[1].split(/(::)/) : [token];
  });
  const found: Reference[] = [];
  const here = modulePathOf(file);
  const scopes: { name: string | null; test: boolean }[] = [];
  let testAttribute = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "cfg" && tokens[i + 1] === "(" && tokens[i + 2] === "test") testAttribute = true;
    if (token === "mod" && isWord(tokens[i + 1]) && tokens[i + 2] === "{") {
      scopes.push({ name: tokens[i + 1], test: testAttribute });
      testAttribute = false;
      i += 2;
      continue;
    }
    if (token === "{") scopes.push({ name: null, test: testAttribute });
    if (token === "}") scopes.pop();
    if (token === "{" || token === ";") testAttribute = false;
    const starts = isWord(token) && tokens[i - 1] !== "::" && (tokens[i + 1] === "::" || tokens[i - 1] === "use");
    const inUseList = tokens[i - 1] === "use" && token === "{";
    const inVisibility = tokens[i - 1] === "in" && tokens[i - 2] === "(";
    if ((!starts && !inUseList) || inVisibility) continue;
    const module = [...here, ...scopes.flatMap((scope) => (scope.name ? [scope.name] : []))];
    const paths: string[][] = [];
    const end = readTree(tokens, i, [], paths);
    const inTest = testAttribute || scopes.some((scope) => scope.test);
    for (const path of paths) found.push({ path: absolute(path, module), inTest });
    if (inUseList) scopes.pop();
    i = Math.max(i, end - 1);
  }
  return found;
}

function facadeProblems(source: string, file: string): Violation[] {
  const tokens = codeTokens(source);
  const problems: Violation[] = [];
  tokens.forEach((token, i) => {
    if (token === "mod" && (LAYERS as readonly string[]).includes(tokens[i + 1]) && /^(pub|\))$/.test(tokens[i - 1] ?? ""))
      problems.push({ file, needle: `mod ${tokens[i + 1]}`, rule: "private-layers", message: `\`${tokens[i + 1]}\` must stay a private mod` });
    if (token === "*" && tokens[i - 1] === "::")
      problems.push({ file, needle: "::*", rule: "explicit-facade", message: "name every re-export; a glob makes the whole layer public" });
    if (["fn", "struct", "enum", "impl", "trait", "static", "const"].includes(token))
      problems.push({ file, needle: token, rule: "explicit-facade", message: `a module's mod.rs only declares and re-exports, found \`${token}\`` });
  });
  return problems;
}

function impurities(source: string, file: string, references: Reference[], dependencies: string[]): Violation[] {
  const problems: Violation[] = [];
  const effectful = new Set(dependencies.filter((name) => !PURE_CRATES.has(name)));
  for (const { path, inTest } of references) {
    if (inTest) continue;
    const text = path.join("::");
    const hit = EFFECTFUL_STD.test(text) || CLOCK.test(text) || (effectful.has(path[0]) && !PURE_ITEMS.has(path.slice(0, 2).join("::")));
    if (hit)
      problems.push({
        file,
        needle: path[path.length - 1],
        rule: "pure-domain",
        message: `\`${text}\` does I/O or reads the clock; do it in infra and pass the result in`,
      });
  }
  const tokens = codeTokens(source.split("#[cfg(test)]")[0]);
  tokens.forEach((token, i) => {
    if (tokens[i - 1] === "." && tokens[i + 1] === "(" && tokens[i + 2] === ")" && DISK_METHODS.has(token))
      problems.push({ file, needle: `.${token}()`, rule: "pure-domain", message: `\`.${token}()\` touches the disk; do it in infra and pass the result in` });
  });
  return problems;
}

function refusal(from: { top: string; layer?: Layer }, path: string[], modules: string[]): string | null {
  const [, top, next] = path;
  if (top === "*" || top === undefined) return "import a named module, not the crate root";
  const known = modules.includes(top) || KERNEL.includes(top) || COMPOSITION.includes(top);
  if (!known) return null;
  if (from.top === top) {
    if (from.layer === "domain" && next !== "domain") return "domain may only use its own domain and shared";
    if (from.layer === "infra" && next !== "domain" && next !== "infra") return "infra may only use its own domain and infra, shared and platform";
    return null;
  }
  if (top === "shared") return null;
  if (from.top === "shared") return "shared is the pure kernel: it may only use itself";
  if (from.layer === "domain") return "domain may only use its own domain and shared";
  if (top === "platform") return null;
  if (from.top === "platform") return "platform may only use shared";
  if (from.layer === "infra") return "infra may only use its own domain and infra, shared and platform";
  if (top === "transport") return "nothing but main.rs may use transport";
  if ((LAYERS as readonly string[]).includes(next)) return `go through ${top}'s mod.rs, not into its ${next}`;
  return null;
}

export function checkModules(sources: Record<string, string>, config: Config): Violation[] {
  const problems: Violation[] = [];
  const modules = Object.keys(config.edges);
  const seen = new Map<string, Set<string>>(modules.map((name) => [name, new Set()]));
  for (const [file, source] of Object.entries(sources)) {
    if (file === "main.rs") continue;
    const [top, second] = file.split("/");
    const isModule = modules.includes(top);
    if (!isModule && !KERNEL.includes(top) && !COMPOSITION.includes(top)) {
      problems.push({
        file,
        needle: "",
        rule: "known-module",
        message: `\`${top}\` is not a module; put the file in one or add it to crates/yardd/modules.json`,
      });
      continue;
    }
    const layer = LAYERS.find((name) => name === second);
    if (isModule && !layer && second !== "mod.rs") {
      problems.push({ file, needle: "", rule: "known-layer", message: `files of \`${top}\` live in ${LAYERS.join(", ")}` });
      continue;
    }
    const references = referencesIn(source, file);
    if (isModule && file === `${top}/mod.rs`) problems.push(...facadeProblems(source, file));
    if (layer === "domain" || top === "shared") problems.push(...impurities(source, file, references, config.dependencies));
    for (const { path } of references) {
      if (path[0] !== "crate") continue;
      const why = refusal({ top, layer }, path, modules);
      if (why) problems.push({ file, needle: path.slice(-2).join("::"), rule: "layers", message: `\`${path.join("::")}\`: ${why}` });
      else if (isModule && path[1] !== top && modules.includes(path[1])) {
        seen.get(top)?.add(path[1]);
        if (!config.edges[top].includes(path[1]))
          problems.push({
            file,
            needle: path.slice(-2).join("::"),
            rule: "module-edges",
            message: `\`${top}\` may not use \`${path[1]}\` (crates/yardd/modules.json)`,
          });
      }
    }
  }
  for (const [from, targets] of Object.entries(config.edges))
    for (const to of targets)
      if (!seen.get(from)?.has(to))
        problems.push({
          file: "modules.json",
          needle: from,
          rule: "module-edges",
          message: `\`${from}\` no longer uses \`${to}\`: remove the edge so it cannot come back`,
        });
  return problems;
}
