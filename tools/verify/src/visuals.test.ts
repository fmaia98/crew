import { describe, expect, test } from "bun:test";
import { gallery } from "./evidence";
import { terminalHtml, terminalLines } from "./term";
import { isEvidenceUrl, visualProblems } from "./visuals";

const SHA = "a".repeat(40);
const url = (name: string) => `https://raw.githubusercontent.com/giovaniif/crew/${SHA}/pr-1/${name}`;
const check = (body: string, files = ["apps/daemon/src/main.rs"], branch = "fix/x") => visualProblems({ body, files, branch }).map((p) => p.code);
const UI = ["apps/web/src/app/App.tsx"];

describe("visual evidence", () => {
  test("a PR without an image fails, with one passes", () => {
    expect(check("Fixed it.")).toEqual(["no-visual-evidence"]);
    expect(check(`![tests](${url("term.png")})`)).toEqual([]);
    expect(check(`<img alt="x" src="${url("term.png")}">`)).toEqual([]);
    expect(check(`[recording](${url("drive.mp4")})`)).toEqual([]);
    expect(check("https://github.com/user-attachments/assets/12ab-34cd")).toEqual([]);
  });

  test("commented-out, quoted and foreign images do not count", () => {
    expect(check(`<!-- ![a](${url("a.png")}) -->`)).toEqual(["no-visual-evidence"]);
    expect(check(`<!-- never closed ![a](${url("a.png")})`)).toEqual(["no-visual-evidence"]);
    expect(check(`\`\`\`\n![a](${url("a.png")})\n\`\`\``)).toEqual(["no-visual-evidence"]);
    expect(check(`\`![a](${url("a.png")})\``)).toEqual(["no-visual-evidence"]);
    expect(check("![badge](https://img.shields.io/badge/tests-pass-green.png)")).toEqual(["no-visual-evidence"]);
    expect(check(`[bundle](${url("bundle.json")})`)).toEqual(["no-visual-evidence"]);
  });

  test("only this repository's assets and GitHub uploads are evidence", () => {
    expect(isEvidenceUrl(`https://raw.githubusercontent.com/someone/else/${SHA}/a.png`)).toBe(false);
    expect(isEvidenceUrl(url("a.png").replace("https", "http"))).toBe(false);
    expect(isEvidenceUrl("https://raw.githubusercontent.com.evil.test/giovaniif/crew/a.png")).toBe(false);
    expect(isEvidenceUrl("not a url")).toBe(false);
  });

  test("an apps/web/ change needs before and after at both viewports", () => {
    expect(check(`![after desktop](${url("a.png")})`, UI)).toEqual(["missing-before-after"]);
    const all = ["before-mobile", "after-mobile", "before-desktop", "after-desktop"].map((name) => `![](${url(`${name}.png`)})`).join("\n");
    expect(check(all, UI)).toEqual([]);
  });

  test("table headers and row names label the images", () => {
    const table = `## Before and after\n\n| | Before | After |\n|---|---|---|\n| Desktop | ![](${url("1.png")}) | ![](${url("2.png")}) |\n| Mobile | ![](${url("3.png")}) | ![](${url("4.png")}) |`;
    expect(check(table, UI)).toEqual([]);
    expect(check(table.replace("| Mobile |", "| Phone |"), UI)).toEqual(["missing-before-after"]);
  });

  test("a heading naming both phases proves neither", () => {
    const body = `## Before and after\n![mobile](${url("1.png")})\n![desktop](${url("2.png")})`;
    expect(check(body, UI)).toEqual(["missing-before-after"]);
  });

  test("an annotated sheet holds both phases", () => {
    expect(check(`![](${url("annotated-mobile.png")}) ![](${url("annotated-desktop.png")})`, UI)).toEqual([]);
  });

  test("only a release PR that touches nothing but versions is exempt", () => {
    expect(check("notes", ["CHANGELOG.md", "Cargo.lock"], "release/1.2.3")).toEqual([]);
    expect(check("notes", ["CHANGELOG.md", "apps/web/src/x.ts"], "release/1.2.3")).toEqual(["no-visual-evidence"]);
    expect(check("notes", ["CHANGELOG.md"], "fix/x")).toEqual(["no-visual-evidence"]);
  });
});

describe("the published bundle's gallery", () => {
  test("satisfies the rule by itself when both refs were shot at both viewports", () => {
    const names = ["p1-send-mobile.png", "p1-send-desktop.png", "p2-send-mobile.png", "p2-send-desktop.png"];
    const urls = Object.fromEntries(names.map((name) => [name, url(name)]));
    const proof = (ref: "base" | "head", files: string[]) => ({ ref, artifacts: files.map((path) => ({ path })) });
    const proofs = [proof("base", names.slice(0, 2)), proof("head", names.slice(2))];
    expect(check(gallery(proofs, urls), UI)).toEqual([]);
    expect(check(gallery(proofs.slice(1), urls), UI)).toEqual(["missing-before-after"]);
    expect(gallery([], urls)).toBe("");
  });
});

describe("terminal images", () => {
  test("colours, carriage returns and long output are cleaned up", () => {
    const esc = String.fromCharCode(27);
    expect(terminalLines(`${esc}[32mok${esc}[0m\n10%\r100%\n\n`, 40)).toEqual(["ok", "100%"]);
    expect(terminalLines("a\nb\nc\nd", 2)).toEqual(["… 2 earlier lines not shown", "c", "d"]);
  });

  test("output is text, never markup", () => {
    expect(terminalHtml("echo <b>", ["<img src=x>"], 1)).toContain("&lt;img src=x&gt;");
  });
});
