import { expect, test } from "bun:test";
import { modeFor } from "./permission";

test("each turn switches to the mode yardd names for it", () => {
  expect(modeFor("full", "full", true)).toBeNull();
  expect(modeFor("plan", "full", true)).toBe("plan");
  expect(modeFor("plan", "plan", false)).toBe("plan");
  expect(modeFor("full", "plan", false)).toBe("bypassPermissions");
  expect(modeFor("ask", "full", false)).toBe("default");
  expect(modeFor(undefined, "full", false)).toBeNull();
  expect(modeFor("", "full", false)).toBeNull();
});
