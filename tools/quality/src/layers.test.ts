import { describe, expect, test } from "bun:test";
import { checkLayers } from "./layers";

const clean: Record<string, string> = {
  "app/main.tsx": 'import { App } from "./ui/App";\nimport "./styles/styles.css";\nconsole.log(<App />);',
  "app/styles/styles.css": ".a { color: red }",
  "app/ui/App.tsx": 'import { Home } from "@/pages/home";\nexport const App = () => <Home />;',
  "pages/home/index.ts": 'export { Home } from "./ui/Home";',
  "pages/home/ui/Home.tsx": 'import { Bar } from "@/widgets/bar";\nimport { row } from "../lib/row";\nexport function Home() { return <Bar row={row} />; }',
  "pages/home/lib/row.ts": "export const row = 1;",
  "widgets/bar/index.ts": 'export { Bar } from "./ui/Bar";',
  "widgets/bar/ui/Bar.tsx": 'import { save } from "@/features/save";\nexport const Bar = () => <b onClick={save} />;',
  "features/save/index.ts": 'export { save } from "./model/save";',
  "features/save/model/save.ts": 'import type { User } from "@/entities/user";\nexport const save = (user: User) => user;',
  "entities/user/index.ts": 'export type { User } from "./model/user";',
  "entities/user/model/user.ts":
    'import { type Team } from "@/entities/team/@x/user";\nimport { size } from "@/shared/lib";\nexport interface User { team: Team; size: typeof size }',
  "entities/team/index.ts": 'export type { Team } from "./model/team";',
  "entities/team/@x/user.ts": 'export type { Team } from "../model/team";',
  "entities/team/model/team.ts": "export type Team = string;",
  "shared/lib/index.ts": 'export { size } from "./size";',
  "shared/lib/size.ts": 'import react from "react";\nexport const { size } = react as any;',
};

const check = (changes: Record<string, string | null> = {}) => {
  const files = Object.entries({ ...clean, ...changes }).filter((entry): entry is [string, string] => entry[1] !== null);
  return checkLayers(new Map(files)).map((problem) => `${problem.file}:${problem.line} ${problem.rule}`);
};

test("a tree that follows the rules has no problems", () => {
  expect(check()).toEqual([]);
});

describe("a layer imports only the layers below it", () => {
  const upward: [string, string][] = [
    ["a named import", 'import { save } from "@/features/save";'],
    ["a type-only import", 'import type { save } from "@/features/save";'],
    ["an inline type import", 'import { type save } from "@/features/save";'],
    ["a side-effect import", 'import "@/features/save";'],
    ["a namespace import", 'import * as all from "@/features/save";'],
    ["a dynamic import", 'export const later = () => import("@/features/save");'],
    ["a type written as import()", 'export type Save = typeof import("@/features/save");'],
    ["a re-export", 'export { save } from "@/features/save";'],
    ["a type re-export", 'export type { save } from "@/features/save";'],
  ];
  for (const [name, source] of upward) {
    test(name, () => expect(check({ "entities/team/lib/up.ts": source })).toContain("entities/team/lib/up.ts:1 ui-layers"));
  }
  test("a relative path does not get around it", () => {
    expect(check({ "entities/team/lib/up.ts": 'import { save } from "../../../features/save";' })).toEqual([
      "entities/team/lib/up.ts:1 ui-public-api",
      "entities/team/lib/up.ts:1 ui-layers",
    ]);
  });
  test("tests follow the same rule", () => {
    expect(check({ "shared/lib/size.test.ts": 'import { App } from "@/pages/home";' })).toContain("shared/lib/size.test.ts:1 ui-layers");
  });
  test("nothing imports app", () => {
    expect(check({ "pages/home/lib/up.ts": 'import { App } from "@/app/ui/App";' })).toContain("pages/home/lib/up.ts:1 ui-layers");
  });
});

describe("slices of one layer do not import each other", () => {
  test("two entities, without the cross API", () => {
    expect(check({ "entities/user/lib/a.ts": 'import type { Team } from "@/entities/team";' })).toEqual(["entities/user/lib/a.ts:1 ui-slices"]);
  });
  test("a cross API made for another slice", () => {
    const user = {
      "entities/pet/index.ts": 'export { a } from "./lib/a";',
      "entities/pet/lib/a.ts": 'import type { Team } from "@/entities/team/@x/user";\nexport const a = 1;',
    };
    expect(check(user)).toEqual(["entities/pet/lib/a.ts:1 ui-slices"]);
  });
  test("a cross API used from a higher layer", () => {
    expect(check({ "features/save/lib/a.ts": 'import type { Team } from "@/entities/team/@x/user";' })).toEqual(["features/save/lib/a.ts:1 ui-slices"]);
  });
  test("only entities may have a cross API", () => {
    expect(check({ "features/save/@x/user.ts": 'export { save } from "../model/save";' })).toContain("features/save/@x/user.ts:1 ui-structure");
  });
});

describe("a slice is used through its index", () => {
  test("a path inside another slice", () => {
    expect(check({ "features/save/lib/a.ts": 'import type { User } from "@/entities/user/model/user";' })).toEqual(["features/save/lib/a.ts:1 ui-public-api"]);
  });
  test("a path inside a shared segment", () => {
    expect(check({ "features/save/lib/a.ts": 'import { size } from "@/shared/lib/size";' })).toEqual(["features/save/lib/a.ts:1 ui-public-api"]);
  });
  test("the alias inside its own slice", () => {
    expect(check({ "pages/home/lib/a.ts": 'import { row } from "@/pages/home/lib/row";' })).toEqual(["pages/home/lib/a.ts:1 ui-public-api"]);
  });
  test("export *", () => {
    expect(check({ "pages/home/index.ts": 'export * from "./ui/Home";' })).toContain("pages/home/index.ts:1 ui-public-api");
  });
  test("a slice without an index", () => {
    expect(check({ "features/drop/lib/a.ts": "export const a = 1;" })).toEqual(["features/drop/lib/a.ts:1 ui-public-api"]);
  });
});

describe("every file has a place", () => {
  for (const file of [
    "store.ts",
    "utils/a.ts",
    "features/a.ts",
    "features/save/save.ts",
    "features/save/helpers/a.ts",
    "shared/a.ts",
    "app/App.tsx",
    "pages/Home/ui/a.ts",
  ]) {
    test(file, () => expect(check({ [file]: "export const a = 1;" })).toContain(`${file}:1 ui-structure`));
  }
  test("a stylesheet outside a slice", () => {
    expect(check({ "styles.css": ".a { color: red }" })).toEqual(["styles.css:1 ui-structure"]);
  });
});

describe("imports resolve", () => {
  test("a file that does not exist", () => {
    expect(check({ "pages/home/lib/a.ts": 'import { b } from "./b";' })).toEqual(["pages/home/lib/a.ts:1 ui-unresolved"]);
  });
  test("a name the index does not export", () => {
    expect(check({ "features/save/lib/a.ts": '\nimport { Admin } from "@/entities/user";' })).toEqual(["features/save/lib/a.ts:2 ui-unresolved"]);
  });
  test("a file outside ui/src, unless a test reads it", () => {
    const source = 'import data from "../../../../crates/data.json";';
    expect(check({ "features/save/lib/a.ts": source })).toEqual(["features/save/lib/a.ts:1 ui-unresolved"]);
    expect(check({ "features/save/lib/a.test.ts": source })).toEqual([]);
  });
});

describe("modules do not import themselves in a circle", () => {
  test("two files of one slice", () => {
    const loop = {
      "pages/home/lib/a.ts": 'import { b } from "./b";\nexport const a = 1;',
      "pages/home/lib/b.ts": 'import { a } from "./a";\nexport const b = 1;',
    };
    expect(check(loop)).toEqual([expect.stringMatching(/^pages\/home\/lib\/[ab]\.ts:1 ui-cycles$/)]);
  });
  test("a file that imports its own index", () => {
    expect(check({ "pages/home/lib/row.ts": 'import { Home } from ".." ;\nexport const row = Home;' })).toEqual([expect.stringContaining("ui-cycles")]);
  });
});
