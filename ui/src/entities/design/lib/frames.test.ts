import { expect, test } from "bun:test";
import type { DesignState } from "@/shared/api";
import { briefSummary, designProgress, frameLabel } from "./frames";

test("the card sums the brief up in one line", () => {
  expect(briefSummary({ brief: "x", screens: ["Overview"], sizes: ["desktop", "iphone"], directions: 3, files: [] })).toBe(
    "Overview · Desktop and iPhone · 3 directions",
  );
  expect(briefSummary({ brief: "x", screens: ["a", "b"], sizes: ["iphone"], directions: 1, files: [] })).toBe("2 screens · iPhone · 1 direction");
});

const brief = (over: Partial<DesignState>): DesignState => ({ rounds: [], directions: 2, sizes: ["desktop", "iphone"], expected: 4, ...over });
const round = (n: number, names: string[]) => ({ round: n, at: 0, frames: names.map((name) => ({ name, bytes: 10 })) });

test("a frame's name reads as its direction and device", () => {
  expect(frameLabel("A-desktop.html")).toBe("A · desktop");
  expect(frameLabel("C-iphone.html")).toBe("C · iPhone");
  expect(frameLabel("hero.html")).toBe("hero");
});

test("while it designs, the written frames are ready, the next one is drafting", () => {
  const p = designProgress(brief({ ready: ["A-desktop.html"] }), true);
  expect(p.slots.map((s) => [s.name, s.state, s.round])).toEqual([
    ["A-desktop.html", "ready", 0],
    ["A-iphone.html", "drafting", null],
    ["B-desktop.html", "waiting", null],
    ["B-iphone.html", "waiting", null],
  ]);
  expect([p.done, p.total, p.next]).toEqual([1, 4, "A · iPhone"]);
});

test("between turns, the last round is what shows", () => {
  const all = ["A-desktop.html", "A-iphone.html", "B-desktop.html", "B-iphone.html"];
  const p = designProgress(brief({ rounds: [round(1, all.slice(0, 3)), round(2, all)] }), false);
  expect(p.slots.every((s) => s.state === "ready" && s.round === 2)).toBe(true);
  expect([p.done, p.total, p.next, p.round]).toEqual([4, 4, null, 2]);
  const short = designProgress(brief({ rounds: [round(1, all.slice(0, 3))] }), false);
  expect(short.slots[3].state).toBe("missing");
  expect(short.done).toBe(3);
});

test("a second round's progress starts again; earlier frames show until redrawn", () => {
  const all = ["A-desktop.html", "A-iphone.html", "B-desktop.html", "B-iphone.html"];
  const p = designProgress(brief({ rounds: [round(1, all)], ready: ["A-desktop.html"] }), true);
  expect(p.slots.map((s) => [s.state, s.round])).toEqual([
    ["ready", 0],
    ["drafting", 1],
    ["waiting", 1],
    ["waiting", 1],
  ]);
  expect(p.done).toBe(1);
});

test("without a brief's shape, the frames it made are the slots", () => {
  const p = designProgress({ rounds: [round(1, ["hero.html", "A-desktop.html"])] }, false);
  expect(p.slots.map((s) => s.name)).toEqual(["hero.html", "A-desktop.html"]);
  expect(p.total).toBe(2);
  const extra = designProgress(brief({ directions: 1, sizes: ["desktop"], ready: ["A-desktop.html", "extra.html"] }), true);
  expect(extra.slots.map((s) => s.name)).toEqual(["A-desktop.html", "extra.html"]);
  expect(extra.total).toBe(1);
});
