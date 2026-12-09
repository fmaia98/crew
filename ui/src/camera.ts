// The camera a board is seen through: what it shows (`scale`), and where its
// top-left sits in the viewport (`x`, `y`). The design review board and the
// board artifact pan and zoom the same way, so the arithmetic lives here.

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface CameraPoint {
  x: number;
  y: number;
}

export const START_CAMERA: Camera = { x: 0, y: 0, scale: 1 };
/** Small enough to see a whole board, large enough to read a label. */
export const MAX_SCALE = 4;
export const BOARD_MIN_SCALE = 0.5;
/** How far one arrow key moves the board, in screen pixels. */
export const KEY_PAN = 48;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Zooms by `factor` around `at` (a point in the viewport): the board point under
 * it stays under it, so a pinch or a ⌘-scroll grows where the pointer is. The
 * board is drawn as `translate(x, y) scale(s)`, so the viewport point `at` sits
 * over the board point `(at - x) / s`; keeping that point at `at` at the new
 * scale gives `x' = at - (at - x) * s' / s`.
 */
export function zoomCamera(camera: Camera, at: CameraPoint, factor: number, min = BOARD_MIN_SCALE, max = MAX_SCALE): Camera {
  const scale = clamp(camera.scale * factor, min, max);
  const ratio = scale / camera.scale;
  return { x: at.x - (at.x - camera.x) * ratio, y: at.y - (at.y - camera.y) * ratio, scale };
}

/** Moves the board by a drag of `dx`, `dy` screen pixels. */
export function panCamera(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

/** A wheel event over a board: pinch or ⌘/Ctrl zooms, anything else pans.
 *  A trackpad's two fingers arrive as small deltas, so the zoom is smooth. */
export function wheelCamera(camera: Camera, at: CameraPoint, event: { deltaX: number; deltaY: number; ctrlKey: boolean; metaKey: boolean }, min = BOARD_MIN_SCALE, max = MAX_SCALE): Camera {
  if (event.ctrlKey || event.metaKey) return zoomCamera(camera, at, 2 ** (-event.deltaY / 200), min, max);
  return panCamera(camera, -event.deltaX, -event.deltaY);
}

/** A key pressed on a focused board: + and − zoom around its middle, 0 goes
 *  back to 100%, and the arrows move it. Anything else is left to the page. */
export function keyCamera(camera: Camera, key: string, center: CameraPoint, min = BOARD_MIN_SCALE, max = MAX_SCALE): Camera | null {
  switch (key) {
    case "+":
    case "=":
      return zoomCamera(camera, center, 1.25, min, max);
    case "-":
    case "_":
      return zoomCamera(camera, center, 0.8, min, max);
    case "0":
      return { ...START_CAMERA };
    case "ArrowLeft":
      return panCamera(camera, KEY_PAN, 0);
    case "ArrowRight":
      return panCamera(camera, -KEY_PAN, 0);
    case "ArrowUp":
      return panCamera(camera, 0, KEY_PAN);
    case "ArrowDown":
      return panCamera(camera, 0, -KEY_PAN);
    default:
      return null;
  }
}

/** The transform that puts the camera's view on screen. */
export const cameraTransform = (camera: Camera) => `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
