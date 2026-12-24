import { expect, test } from "bun:test";
import { commentChange, designData, pinsOn, revisionMessage } from "./designData";

const raw = {
  url: "https://claude.ai/artifact/X",
  directions: 2,
  sizes: ["desktop", "iphone"],
  rounds: [
    { round: 1, at: 1, frames: ["A-desktop.html", "A-iphone.html", "B-desktop.html", "B-iphone.html"] },
    { round: 2, at: 2, frames: ["A-desktop.html", "B-desktop.html"] },
  ],
  comments: [
    { id: "c1", round: 1, frame: "B-desktop.html", x: 0.5, y: 0.25, text: "Too loud" },
    { id: "c2", round: 2, frame: "B-desktop.html", x: 0.1, y: 0.9, text: "Better", sent: true },
    { id: "c3", round: 1, frame: "B-desktop.html", x: 0.2, y: 0.2, text: "Move up" },
  ],
};

test("the artifact's data reads as rounds, directions and comments, whatever is missing", () => {
  const d = designData(raw);
  expect(d.rounds.map((r) => r.round)).toEqual([1, 2]);
  expect(d.directions).toEqual(["A", "B"]);
  expect(d.comments).toHaveLength(3);
  const empty = designData({});
  expect(empty).toMatchObject({ rounds: [], directions: [], comments: [], url: null });
  expect(designData({ rounds: "x", comments: [{ id: 1 }, null] }).comments).toEqual([]);
  expect(designData({ url: "javascript:alert(1)" }).url).toBeNull();
});

test("pins are numbered per frame and round, in the order they were made", () => {
  const d = designData(raw);
  expect(pinsOn(d.comments, 1, "B-desktop.html").map((p) => [p.n, p.id])).toEqual([
    [1, "c1"],
    [2, "c3"],
  ]);
  expect(pinsOn(d.comments, 2, "B-desktop.html").map((p) => p.n)).toEqual([1]);
  expect(pinsOn(d.comments, 1, "A-desktop.html")).toEqual([]);
});

test("a comment's change line names the frame and round", () => {
  expect(commentChange({ id: "c1", round: 2, frame: "B-iphone.html", x: 0, y: 0, text: "Plan card under usage" })).toBe(
    "Comment on B · iPhone (R2): Plan card under usage",
  );
});

test("a revision request carries the owner's words and the unsent pins of the round", () => {
  const d = designData(raw);
  const text = revisionMessage("Go with B, quieter.", d.comments, 1);
  expect(text).toBe(
    [
      "Revision request for round 1:",
      "",
      "Go with B, quieter.",
      "",
      "Comments on round 1:",
      "1. B · desktop, at 50% across and 25% down: Too loud",
      "2. B · desktop, at 20% across and 20% down: Move up",
      "",
      "Make the next round from this; keep what was not mentioned.",
    ].join("\n"),
  );
  expect(revisionMessage("Just this.", [], 2)).toBe(
    "Revision request for round 2:\n\nJust this.\n\nMake the next round from this; keep what was not mentioned.",
  );
});

test("the picked direction reads back with its state, and junk is dropped", () => {
  expect(designData({ picked: { direction: "B", round: 1, status: "writing" } }).picked).toEqual({ direction: "B", round: 1, status: "writing" });
  expect(designData({ picked: { direction: "Z", round: 1, status: "done" } }).picked).toBeNull();
  expect(designData({ picked: "B" }).picked).toBeNull();
});
