export type Point = { x: number; y: number };
export type Tool = "hand" | "pen" | "arrow" | "box" | "text";
export type Mark = { kind: Exclude<Tool, "hand">; color: string; points: Point[]; text?: string };

export const marks = {
  hand: ["Pan", "M8 12V6a2 2 0 1 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v9a6 6 0 0 1-6 6h-1c-2 0-4-1-5-3l-4-5a2 2 0 0 1 3-3l1 2"],
  pen: ["Pen", "m4 16 12-12 4 4L8 20H4zM14 6l4 4"],
  arrow: ["Arrow", "M5 19 19 5M10 5h9v9"],
  box: ["Box", "M4 4h16v16H4z"],
  text: ["Text", "M5 5h14M12 5v14m-4 0h8"],
} as const;
export const palette = { Red: "--bad-ink", Amber: "--warn-ink", Blue: "--info" } as const;

export function drawMarks(ctx: CanvasRenderingContext2D, list: Mark[], scale: number) {
  for (const { kind, points, text, color } of list) {
    const first = points[0],
      last = points[points.length - 1];
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 3 * scale;
    ctx.lineJoin = ctx.lineCap = "round";
    if (kind === "box") {
      ctx.strokeRect(first.x, first.y, last.x - first.x, last.y - first.y);
    } else if (kind === "text") {
      ctx.font = `600 ${16 * scale}px Inter, sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText(text ?? "", first.x, first.y);
    } else {
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
      if (kind === "arrow") {
        const angle = Math.atan2(last.y - first.y, last.x - first.x);
        for (const wing of [-Math.PI / 6, Math.PI / 6]) {
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(last.x - 12 * scale * Math.cos(angle + wing), last.y - 12 * scale * Math.sin(angle + wing));
        }
      }
      ctx.stroke();
    }
  }
}

export function inside(point: Point, width: number, height: number) {
  return point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height;
}

export function drawPicture(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  comparison: HTMLImageElement | undefined,
  split: number,
  width: number,
  height: number,
) {
  ctx.drawImage(image, 0, 0, width, height);
  if (!comparison) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, (width * split) / 100, height);
  ctx.clip();
  const fit = Math.min(width / comparison.naturalWidth, height / comparison.naturalHeight);
  const w = comparison.naturalWidth * fit,
    h = comparison.naturalHeight * fit;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(comparison, (width - w) / 2, (height - h) / 2, w, h);
  ctx.restore();
}
