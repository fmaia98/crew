import { describe, expect, test } from "bun:test";
import { offscreen } from "./offscreenUnread";

const view = { top: 100, bottom: 500 };
const row = (top: number) => ({ top, bottom: top + 30 });

describe("offscreen", () => {
  test("nothing unread, or every unread row in view: no pill", () => {
    expect(offscreen(view, [])).toEqual({ above: null, below: null });
    expect(offscreen(view, [row(120), row(460)])).toEqual({ above: null, below: null });
  });
  test("a row mostly in view counts as seen; mostly out does not", () => {
    expect(offscreen(view, [row(480)])).toEqual({ above: null, below: null });
    expect(offscreen(view, [row(490)])).toEqual({ above: null, below: 0 });
    expect(offscreen(view, [row(75)])).toEqual({ above: 0, below: null });
  });
  test("the nearest one on each side", () => {
    expect(offscreen(view, [row(-200), row(40), row(300), row(700), row(560)])).toEqual({ above: 1, below: 4 });
  });
});
