import { expect, test } from "bun:test";
import { pickedLabel } from "@/entities/design";
import { handbackLine } from "./HandbackCard";

test("a design session's row says which direction was picked once its spec is handed back", () => {
  expect(pickedLabel({ rounds: [], picked: { direction: "B", round: 2, status: "done" } })).toBe("done · picked B");
  expect(pickedLabel({ rounds: [], picked: { direction: "A", round: 1, status: "writing" } })).toBe("writing spec for A");
  expect(pickedLabel({ rounds: [], picked: { direction: "A", round: 1, status: "failed" } })).toBeNull();
  expect(pickedLabel({ rounds: [] })).toBeNull();
});

test("the hand-back card says what went into the agent's context", () => {
  expect(handbackLine({ frames: ["B-desktop.html", "B-iphone.html"], comments: 1 }, "Codex")).toBe("Added to Codex's context · 2 frames, 1 spec, 1 comment");
  expect(handbackLine({ frames: ["B-desktop.html"], comments: 0 }, "Grok")).toBe("Added to Grok's context · 1 frame, 1 spec");
});
