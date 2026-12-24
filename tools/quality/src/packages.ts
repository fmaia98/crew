import { posix } from "node:path";
import { readModule } from "./layers";

const ROOT_LOCKS = new Set(["bun.lock", "Cargo.lock"]);

export interface Manifest {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface PackageProblem {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export interface Workspace {
  files: string[];
  manifests: Map<string, Manifest>;
  sources: Map<string, string>;
}

const SCOPE = "@crew/";
const MAY_USE: Record<string, string[]> = { packages: ["packages"], apps: ["packages", "apps"], tools: ["packages", "apps", "tools"] };

export const packageOf = (file: string): string | null => /^(apps|packages|tools)\/[^/]+(?=\/)/.exec(file)?.[0] ?? null;

const dependenciesOf = (manifest: Manifest | undefined) => Object.keys({ ...manifest?.dependencies, ...manifest?.devDependencies });

const crewPackage = (specifier: string) => (specifier.startsWith(SCOPE) ? specifier.split("/").slice(0, 2).join("/") : null);

export function checkPackages({ files, manifests, sources }: Workspace): PackageProblem[] {
  const problems: PackageProblem[] = [];
  const add = (file: string, line: number, rule: string, message: string) => problems.push({ file, line, rule, message });
  const folders = [...new Set(files.map(packageOf).filter((folder) => folder !== null))].sort();
  const folderByName = new Map(folders.map((folder) => [SCOPE + posix.basename(folder), folder]));

  for (const file of files) {
    if (/^(apps|packages|tools)\/[^/]+$/.test(file)) add(file, 1, "package-structure", `${posix.dirname(file)}/ holds only packages; put the file in one`);
    if (!ROOT_LOCKS.has(file) && /(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock)$/.test(file))
      add(file, 1, "package-lockfile", "the repository has one bun.lock and one Cargo.lock, at the root");
  }

  for (const folder of folders) {
    const manifest = manifests.get(folder);
    const path = `${folder}/package.json`;
    const name = SCOPE + posix.basename(folder);
    if (!manifest) {
      add(path, 1, "package-manifest", `${folder} needs a package.json named ${name}`);
      continue;
    }
    if (manifest.name !== name) add(path, 1, "package-manifest", `the package in ${folder} must be named ${name}`);
    const allowed = MAY_USE[folder.split("/")[0]];
    for (const dependency of dependenciesOf(manifest)) {
      if (!dependency.startsWith(SCOPE)) continue;
      const target = folderByName.get(dependency);
      if (!target) add(path, 1, "package-direction", `${dependency} is not a package here`);
      else if (!allowed.includes(target.split("/")[0])) add(path, 1, "package-direction", `${folder} may not depend on ${target}`);
    }
  }

  for (const [file, source] of sources) {
    const folder = packageOf(file);
    if (!folder) continue;
    const declared = dependenciesOf(manifests.get(folder));
    for (const { specifier, line } of readModule(file.endsWith(".ts") ? file : `${file}.tsx`, source).imports) {
      if (specifier.startsWith(".") && packageOf(posix.join(posix.dirname(file), specifier, "index")) !== folder)
        add(file, line, "package-boundary", `${specifier} leaves ${folder}: import the package by name and list it in ${folder}/package.json`);
      const used = crewPackage(specifier);
      if (used && used !== manifests.get(folder)?.name && !declared.includes(used))
        add(file, line, "package-undeclared", `${used} is not in ${folder}/package.json`);
    }
  }
  return problems;
}
