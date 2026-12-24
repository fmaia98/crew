import { describe, expect, test } from "bun:test";
import { findComments, stripComments, tokensOf } from "./comments";
import { type Language, languageOf } from "./files";

const strip = (language: Language, lines: string[]) => stripComments(language, lines.join("\n")).split("\n");

describe("finds comments", () => {
  const cases: [Language, string, string[]][] = [
    ["rust", '//! top\n/// doc\nfn a() { let s = "// no"; let r = r#"/* no */"#; } // end', ["//! top", "/// doc", "// end"]],
    ["rust", 'json!({\n  // inside a macro\n  "a": 1 /* b */\n})', ["// inside a macro", "/* b */"]],
    ["rust", "fn a<'a>(c: char) -> bool { c == '\"' || c == '/' } // yes", ["// yes"]],
    ["ts", 'const u = "https://a.b"; const r = /\\/\\/x/; const t = `// ${1 /* in */}`;', ["/* in */"]],
    ["tsx", "const a = <p>{/* gone */}// text stays</p>;", ["{/* gone */}"]],
    ["css", '/* a */ .a { content: "/* no */" }', ["/* a */"]],
    ["bash", "#!/bin/bash\n# a\necho '# no' # b\ncat <<EOF\n# no\nEOF\necho ${#a}", ["# a", "# b"]],
    ["yaml", "# a\nb: '# no'\nrun: |\n  # c\n  echo hi # d\ntext: |\n  # no", ["# a", "# c", "# d"]],
    ["toml", '# a\nb = "# no" # c', ["# a", "# c"]],
    ["swift", '/// a\nlet b = """\n// no\n""" // c', ["/// a", "// c"]],
    ["html", "<!-- a --><style>/* b */</style><script>// c\n</script>", ["<!-- a -->", "/* b */", "// c"]],
    ["xml", "<plist><!-- a --></plist>", ["<!-- a -->"]],
    ["dockerfile", "# a\nRUN echo '#no'", ["# a"]],
  ];
  for (const [language, source, expected] of cases) {
    test(`${language}: ${JSON.stringify(source).slice(0, 60)}`, () => {
      expect(findComments(language, source).map((span) => source.slice(span.start, span.end))).toEqual(expected);
    });
  }
});

describe("strips comments", () => {
  test("takes the whole line and does not leave doubled blank lines", () => {
    expect(strip("ts", ["const a = 1;", "", "// why", "", "const b = 2;"])).toEqual(["const a = 1;", "", "const b = 2;"]);
  });
  test("keeps the blank line that separated two blocks", () => {
    expect(strip("ts", ["const a = 1;", "", "// why", "const b = 2;"])).toEqual(["const a = 1;", "", "const b = 2;"]);
  });
  test("keeps the code before a trailing comment", () => {
    expect(strip("rust", ["let a = 1; // one", "let b = 2;"])).toEqual(["let a = 1;", "let b = 2;"]);
  });
  test("spans several lines", () => {
    expect(strip("ts", ["/**", " * Doc", " */", "export const a = 1;"])).toEqual(["export const a = 1;"]);
  });
  test("opens and closes blocks cleanly", () => {
    expect(strip("rust", ["fn a() {", "    // first", "", "    b();", "", "    // last", "}"])).toEqual(["fn a() {", "    b();", "}"]);
  });
  test("never glues two words together", () => {
    expect(strip("ts", ["return/* x */a;"])).toEqual(["return a;"]);
  });
  test("leaves unicode around a comment intact", () => {
    expect(strip("ts", ['const a = "→ é 🎉"; // 🎉 b', 'const b = "→";'])).toEqual(['const a = "→ é 🎉";', 'const b = "→";']);
  });
  test("changes no token", () => {
    const source = "#!/usr/bin/env bun\n// a\nconst x = /* b */ 1; // c\n";
    expect(tokensOf("ts", stripComments("ts", source))).toEqual(tokensOf("ts", source));
  });
});

test("a comment opening a workflow script does not change its tokens", () => {
  const source = "jobs:\n  a:\n    run: |\n      # why\n      echo hi\n    b: 1\n";
  const stripped = stripComments("yaml", source);
  expect(stripped).toBe("jobs:\n  a:\n    run: |\n      echo hi\n    b: 1\n");
  expect(tokensOf("yaml", stripped)).toEqual(tokensOf("yaml", source));
});

test("recognises scripts without an extension", () => {
  expect(languageOf("tools/verify/fakes/gh", "#!/usr/bin/env bun")).toBe("tsx");
  expect(languageOf("tools/verify/yv", "#!/bin/bash")).toBe("bash");
  expect(languageOf("LICENSE", "MIT")).toBeNull();
  expect(languageOf("docs/a.md", "# Title")).toBeNull();
});
