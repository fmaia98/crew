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
export const MAX_SCALE = 4;
export const BOARD_MIN_SCALE = 0.5;
export const KEY_PAN = 48;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function zoomCamera(camera: Camera, at: CameraPoint, factor: number, min = BOARD_MIN_SCALE, max = MAX_SCALE): Camera {
  const scale = clamp(camera.scale * factor, min, max);
  const ratio = scale / camera.scale;
  return { x: at.x - (at.x - camera.x) * ratio, y: at.y - (at.y - camera.y) * ratio, scale };
}

export function panCamera(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

export function wheelCamera(
  camera: Camera,
  at: CameraPoint,
  event: { deltaX: number; deltaY: number; ctrlKey: boolean; metaKey: boolean },
  min = BOARD_MIN_SCALE,
  max = MAX_SCALE,
): Camera {
  if (event.ctrlKey || event.metaKey) return zoomCamera(camera, at, 2 ** (-event.deltaY / 200), min, max);
  return panCamera(camera, -event.deltaX, -event.deltaY);
}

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

export const cameraTransform = (camera: Camera) => `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
