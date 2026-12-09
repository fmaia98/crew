import { expect, test } from "bun:test";
import { BOARD_MIN_SCALE, MAX_SCALE, START_CAMERA, cameraTransform, keyCamera, panCamera, wheelCamera, zoomCamera } from "./camera";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
/** The board point drawn under a viewport point, given `translate(x, y) scale(s)`. */
const under = (camera: { x: number; y: number; scale: number }, x: number, y: number) => ({ x: (x - camera.x) / camera.scale, y: (y - camera.y) / camera.scale });

test("zooming keeps what sits under the pointer under it", () => {
  const before = { x: -120, y: 40, scale: 1.5 };
  const point = { x: 300, y: 200 };
  const after = zoomCamera(before, point, 2);
  expect(after.scale).toBe(3);
  expect(near(under(after, point.x, point.y).x, under(before, point.x, point.y).x)).toBe(true);
  expect(near(under(after, point.x, point.y).y, under(before, point.x, point.y).y)).toBe(true);
  // From the top-left corner: a 2x zoom at (100, 100) keeps (100, 100) where it is.
  expect(zoomCamera({ x: 0, y: 0, scale: 1 }, { x: 100, y: 100 }, 2)).toEqual({ x: -100, y: -100, scale: 2 });
});

test("zoom stops at the board's limits", () => {
  expect(zoomCamera({ ...START_CAMERA }, { x: 0, y: 0 }, 100).scale).toBe(MAX_SCALE);
  expect(zoomCamera({ ...START_CAMERA }, { x: 0, y: 0 }, 0.001).scale).toBe(BOARD_MIN_SCALE);
});

test("a plate's drag moves the board with the hand, whatever its zoom", () => {
  expect(panCamera({ x: 10, y: 10, scale: 2 }, 30, -20)).toEqual({ x: 40, y: -10, scale: 2 });
});

test("a plain wheel pans and a pinch or ⌘-scroll zooms, where the pointer is", () => {
  const camera = { ...START_CAMERA };
  expect(wheelCamera(camera, { x: 0, y: 0 }, { deltaX: 20, deltaY: 35, ctrlKey: false, metaKey: false })).toEqual({ x: -20, y: -35, scale: 1 });
  const pinched = wheelCamera(camera, { x: 100, y: 100 }, { deltaX: 0, deltaY: -200, ctrlKey: true, metaKey: false });
  expect(near(pinched.scale, 2)).toBe(true);
  const scrolled = wheelCamera(camera, { x: 100, y: 100 }, { deltaX: 0, deltaY: -200, ctrlKey: false, metaKey: true });
  expect(near(scrolled.scale, 2)).toBe(true);
  // A trackpad pinch arrives in tiny steps: it grows a little, not all at once.
  const small = wheelCamera(camera, { x: 0, y: 0 }, { deltaX: 0, deltaY: -4, ctrlKey: true, metaKey: false });
  expect(small.scale > 1 && small.scale < 1.1).toBe(true);
});

test("the keys zoom around the middle, reset to 100% and nudge the board", () => {
  const camera = { x: 30, y: 30, scale: 1 };
  const center = { x: 200, y: 150 };
  expect(keyCamera(camera, "+", center)?.scale).toBe(1.25);
  expect(keyCamera(camera, "=", center)?.scale).toBe(1.25);
  expect(near(keyCamera(camera, "-", center)!.scale, 0.8)).toBe(true);
  expect(keyCamera(camera, "0", center)).toEqual(START_CAMERA);
  expect(keyCamera(camera, "ArrowRight", center)).toEqual({ x: -18, y: 30, scale: 1 });
  expect(keyCamera(camera, "ArrowDown", center)).toEqual({ x: 30, y: -18, scale: 1 });
  expect(keyCamera(camera, "a", center)).toBeNull();
});

test("the transform is a plain translate and scale", () => {
  expect(cameraTransform({ x: 12, y: -8, scale: 2 })).toBe("translate(12px, -8px) scale(2)");
});
