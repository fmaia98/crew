import { describe, expect, test } from "bun:test";
import { checkPackages, type Manifest, packageOf } from "./packages";

const MANIFESTS: Record<string, Manifest> = {
  "apps/web": { name: "@crew/web", devDependencies: { "@crew/fixtures": "workspace:*" } },
  "apps/mobile": { name: "@crew/mobile", dependencies: { "@crew/web": "workspace:*" } },
  "packages/fixtures": { name: "@crew/fixtures" },
  "tools/verify": { name: "@crew/verify", devDependencies: { "@crew/web": "workspace:*" } },
};
const SOURCES: Record<string, string> = {
  "apps/web/src/a.test.ts": 'import data from "@crew/fixtures/board.json";\nimport { b } from "./b";\nimport React from "react";',
  "apps/web/src/b.ts": 'export { c } from "../lib/c";',
  "apps/mobile/mermaid/diagram.js": 'import { graph } from "@crew/web/graph";',
  "tools/verify/src/cli.ts": 'import { faces } from "@crew/web/faces";',
  "packages/fixtures/board.json": "",
};

function check(sources: Record<string, string> = {}, manifests: Record<string, Manifest | null> = {}, files: string[] = []): string[] {
  const merged = Object.entries({ ...MANIFESTS, ...manifests }).filter((entry): entry is [string, Manifest] => entry[1] !== null);
  const all = { ...SOURCES, ...sources };
  return checkPackages({
    files: [...Object.keys(all), ...merged.map(([folder]) => `${folder}/package.json`), ...files],
    manifests: new Map(merged),
    sources: new Map(Object.entries(all).filter(([file]) => !file.endsWith(".json"))),
  }).map((problem) => `${problem.file}:${problem.line} ${problem.rule}`);
}

describe("package boundaries", () => {
  test("declared packages imported by name are fine", () => expect(check()).toEqual([]));

  test("a relative import may not leave its package", () => {
    expect(check({ "apps/web/src/b.ts": 'const x = 1;\nimport data from "../../../packages/fixtures/board.json";' })).toEqual([
      "apps/web/src/b.ts:2 package-boundary",
    ]);
    expect(check({ "apps/web/src/b.ts": 'const load = () => import("../../mobile/x");' })).toEqual(["apps/web/src/b.ts:1 package-boundary"]);
    expect(check({ "apps/web/root.ts": 'import x from "./src/b";' })).toEqual([]);
  });

  test("a script without an extension is read too", () => {
    expect(check({ "apps/web/bin/run": '#!/usr/bin/env bun\nimport x from "../../../tools/verify/src/cli";' })).toEqual([
      "apps/web/bin/run:2 package-boundary",
    ]);
  });

  test("a package that is used must be declared", () => {
    expect(check({ "tools/verify/src/cli.ts": 'import data from "@crew/fixtures/board.json";' })).toEqual(["tools/verify/src/cli.ts:1 package-undeclared"]);
  });

  test("packages do not depend on apps, and apps do not depend on tools", () => {
    const fixtures = { name: "@crew/fixtures", dependencies: { "@crew/web": "workspace:*" } };
    expect(check({}, { "packages/fixtures": fixtures })).toEqual(["packages/fixtures/package.json:1 package-direction"]);
    const web = { ...MANIFESTS["apps/web"], dependencies: { "@crew/verify": "workspace:*" } };
    expect(check({}, { "apps/web": web })).toEqual(["apps/web/package.json:1 package-direction"]);
  });

  test("every folder is a package named after itself", () => {
    expect(check({ "apps/watch/src/a.ts": "" })).toEqual(["apps/watch/package.json:1 package-manifest"]);
    expect(check({}, { "packages/fixtures": { name: "fixtures" } })).toEqual(["packages/fixtures/package.json:1 package-manifest"]);
  });

  test("no loose files between packages and no second lockfile", () => {
    expect(check({}, {}, ["apps/notes.md"])).toEqual(["apps/notes.md:1 package-structure"]);
    expect(check({}, {}, ["apps/web/bun.lock"])).toEqual(["apps/web/bun.lock:1 package-lockfile"]);
    expect(check({}, {}, ["bun.lock", "Cargo.lock"])).toEqual([]);
    expect(check({}, {}, ["package-lock.json"])).toEqual(["package-lock.json:1 package-lockfile"]);
    expect(check({}, {}, ["scripts/yarn.lock"])).toEqual(["scripts/yarn.lock:1 package-lockfile"]);
  });

  test("the root is not a package", () => expect(packageOf("scripts/release.sh")).toBeNull());
});
