import { posix } from "node:path";
import { Lang, parse, type SgNode } from "@ast-grep/napi";

export interface LayerProblem {
  file: string;
  line: number;
  rule: string;
  message: string;
}

interface Import {
  specifier: string;
  line: number;
  names: string[];
}

interface Module {
  imports: Import[];
  exports: Set<string>;
  star: number[];
}

interface Place {
  layer: string;
  slice: string | null;
  segment: string | null;
  crossApi: string | null;
}

export const LAYERS = ["shared", "entities", "features", "widgets", "pages", "app"];
const SLICED = new Set(["entities", "features", "widgets", "pages"]);
const SEGMENTS = new Set(["ui", "model", "lib", "api", "config"]);
const APP_SEGMENTS = new Set([...SEGMENTS, "styles"]);
const APP_ENTRY = "app/main.tsx";
const SLICE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const findAll = (root: SgNode, kinds: string[]): SgNode[] =>
  root.findAll({ rule: { any: kinds.map((kind) => ({ kind })) } } as unknown as Parameters<SgNode["findAll"]>[0]);

const unquoted = (node: SgNode) => node.text().slice(1, -1);

const lineOf = (node: SgNode) => node.range().start.line + 1;

const localNames = (node: SgNode): string[] => {
  const name = node.field("name");
  if (name && String(name.kind()) !== "object_pattern" && String(name.kind()) !== "array_pattern") return [name.text()];
  return name ? findAll(name, ["shorthand_property_identifier_pattern", "identifier"]).map((found) => found.text()) : [];
};

export function readModule(file: string, source: string): Module {
  const root = parse(file.endsWith(".tsx") ? Lang.Tsx : Lang.TypeScript, source).root();
  const module: Module = { imports: [], exports: new Set(), star: [] };
  for (const node of findAll(root, ["import_statement"])) {
    const from = node.field("source");
    if (!from) continue;
    const names = findAll(node, ["import_specifier"]).map((specifier) => specifier.field("name")?.text() ?? "");
    const clause = node.children().find((child) => String(child.kind()) === "import_clause");
    if (clause?.children().some((child) => String(child.kind()) === "identifier")) names.push("default");
    module.imports.push({ specifier: unquoted(from), line: lineOf(node), names });
  }
  for (const node of findAll(root, ["export_statement"])) {
    const from = node.field("source");
    const specifiers = findAll(node, ["export_specifier"]);
    for (const specifier of specifiers) module.exports.add((specifier.field("alias") ?? specifier.field("name"))?.text() ?? "");
    if (from)
      module.imports.push({ specifier: unquoted(from), line: lineOf(node), names: specifiers.map((specifier) => specifier.field("name")?.text() ?? "") });
    if (from && specifiers.length === 0) module.star.push(lineOf(node));
    if (/^export\s+default\b/.test(node.text())) module.exports.add("default");
    const declaration = node.field("declaration");
    if (!declaration) continue;
    const declared = findAll(declaration, ["variable_declarator"]).filter((found) => found.parent()?.range().start.index === declaration.range().start.index);
    for (const name of declared.length > 0 ? declared.flatMap(localNames) : localNames(declaration)) module.exports.add(name);
  }
  for (const node of findAll(root, ["call_expression"])) {
    const callee = node.field("function");
    const argument = node
      .field("arguments")
      ?.children()
      .find((child) => String(child.kind()) === "string");
    if (argument && (String(callee?.kind()) === "import" || callee?.text() === "require"))
      module.imports.push({ specifier: unquoted(argument), line: lineOf(node), names: [] });
  }
  return module;
}

export function placeOf(file: string): Place | string {
  const [layer, ...rest] = file.split("/");
  if (!LAYERS.includes(layer)) return `sits outside the layers (${[...LAYERS].reverse().join(", ")})`;
  if (!SLICED.has(layer)) {
    if (file === APP_ENTRY) return { layer, slice: null, segment: null, crossApi: null };
    const allowed = layer === "app" ? APP_SEGMENTS : SEGMENTS;
    if (rest.length < 2 || !allowed.has(rest[0])) return `is not in a segment of ${layer} (${[...allowed].join(", ")})`;
    return { layer, slice: null, segment: rest[0], crossApi: null };
  }
  const [slice, segment, name] = rest;
  if (rest.length === 1 || !SLICE_NAME.test(slice)) return `is not in a slice of ${layer}`;
  if (rest.length === 2 && segment === "index.ts") return { layer, slice, segment: null, crossApi: null };
  if (segment === "@x") {
    if (layer !== "entities" || rest.length !== 3) return "uses @x, which only entities may have";
    return { layer, slice, segment, crossApi: name.replace(/\.ts$/, "") };
  }
  if (rest.length < 3 || !SEGMENTS.has(segment)) return `is not in a segment of ${layer}/${slice} (${[...SEGMENTS].join(", ")})`;
  return { layer, slice, segment, crossApi: null };
}

const unitOf = (place: Place) => (place.slice ? `${place.layer}/${place.slice}` : place.layer === "shared" ? `shared/${place.segment}` : place.layer);

function resolve(from: string, specifier: string, files: Map<string, unknown>): { path: string | null; alias: boolean } | null {
  const alias = specifier.startsWith("@/");
  if (!alias && !specifier.startsWith(".")) return null;
  const base = alias ? specifier.slice(2) : posix.join(posix.dirname(from), specifier);
  const path = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((candidate) => files.has(candidate)) ?? null;
  return { path, alias };
}

function cyclesIn(graph: Map<string, Set<string>>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const visit = (node: string) => {
    index.set(node, index.size);
    low.set(node, index.get(node) ?? 0);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (stack.includes(next)) low.set(node, Math.min(low.get(node) ?? 0, index.get(next) ?? 0));
    }
    if (low.get(node) !== index.get(node)) return;
    const members = stack.splice(stack.indexOf(node));
    if (members.length > 1 || graph.get(node)?.has(node)) cycles.push(members.reverse());
  };
  for (const node of graph.keys()) if (!index.has(node)) visit(node);
  return cycles;
}

export function checkLayers(sources: Map<string, string>): LayerProblem[] {
  const problems: LayerProblem[] = [];
  const add = (file: string, line: number, rule: string, message: string) => problems.push({ file, line, rule, message });
  const modules = new Map<string, Module>();
  const graph = new Map<string, Set<string>>();
  const units = new Map<string, string>();
  for (const [file, source] of sources) if (/\.tsx?$/.test(file)) modules.set(file, readModule(file, source));

  for (const file of sources.keys()) {
    const place = placeOf(file);
    if (typeof place === "string") add(file, 1, "ui-structure", place);
    else if (place.layer !== "app") units.set(unitOf(place), file);
  }
  for (const [unit, file] of units) if (!sources.has(`${unit}/index.ts`)) add(file, 1, "ui-public-api", `${unit} has no index.ts`);

  for (const [file, module] of modules) {
    const from = placeOf(file);
    const edges = new Set<string>();
    graph.set(file, edges);
    for (const line of module.star) add(file, line, "ui-public-api", "export the names one by one, not with export *");
    for (const found of module.imports) {
      const target = resolve(file, found.specifier, sources);
      if (!target) continue;
      const outside = !target.alias && posix.join(posix.dirname(file), found.specifier).startsWith("..");
      if (outside && /\.test\.tsx?$/.test(file)) continue;
      if (!target.path) {
        add(file, found.line, "ui-unresolved", outside ? `${found.specifier} is outside apps/web/src` : `${found.specifier} does not exist`);
        continue;
      }
      const exported = modules.get(target.path);
      if (exported) edges.add(target.path);
      if (exported && exported.star.length === 0)
        for (const name of found.names) if (!exported.exports.has(name)) add(file, found.line, "ui-unresolved", `${found.specifier} does not export ${name}`);
      const to = placeOf(target.path);
      if (typeof from === "string" || typeof to === "string") continue;
      if (unitOf(from) === unitOf(to)) {
        if (target.alias) add(file, found.line, "ui-public-api", `${found.specifier} is in the same slice: import it with a relative path`);
        continue;
      }
      if (!target.alias) add(file, found.line, "ui-public-api", `${found.specifier} leaves the slice: import ${unitOf(to)} as @/${unitOf(to)}`);
      const distance = LAYERS.indexOf(from.layer) - LAYERS.indexOf(to.layer);
      if (distance < 0) add(file, found.line, "ui-layers", `${from.layer} may not import from ${to.layer}`);
      if (distance === 0 && from.layer !== "shared") {
        if (to.crossApi === null) add(file, found.line, "ui-slices", `${unitOf(from)} may not import ${unitOf(to)}: they are in the same layer`);
        else if (to.crossApi !== from.slice) add(file, found.line, "ui-slices", `${unitOf(to)}/@x/${to.crossApi} is only for ${to.layer}/${to.crossApi}`);
        continue;
      }
      if (to.crossApi !== null) add(file, found.line, "ui-slices", `${found.specifier} is only for entities/${to.crossApi}`);
      else if (target.path !== `${unitOf(to)}/index.ts`)
        add(file, found.line, "ui-public-api", `${found.specifier} reaches inside ${unitOf(to)}: import @/${unitOf(to)}`);
    }
  }
  for (const cycle of cyclesIn(graph)) add(cycle[0], 1, "ui-cycles", `imports itself through ${[...cycle.slice(1), cycle[0]].join(" -> ")}`);
  return problems;
}
