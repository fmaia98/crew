import type { BoardEdge, BoardPoint } from "../model/board";
import type { PlacedNode, Rect } from "../model/placement";

export type RoutedEdge = { edge: BoardEdge; points: BoardPoint[]; label?: Rect };

const CLEARANCE = 8;
const PORT_INSET = 12;
const LABEL_HEIGHT = 20;
const BEND_COST = 18;

const samePoint = (a: BoardPoint, b: BoardPoint) => a.x === b.x && a.y === b.y;
const distance = (a: BoardPoint, b: BoardPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const clampPort = (value: number, origin: number, size: number) => Math.max(origin + PORT_INSET, Math.min(origin + size - PORT_INSET, value));

function simplify(points: BoardPoint[]): BoardPoint[] {
  const result: BoardPoint[] = [];
  for (const point of points) {
    if (result.length && samePoint(result.at(-1)!, point)) continue;
    if (result.length >= 2) {
      const [a, b] = result.slice(-2);
      if (((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y)) && distance(a, b) + distance(b, point) === distance(a, point)) result.pop();
    }
    result.push(point);
  }
  return result;
}

function intersects(a: BoardPoint, b: BoardPoint, box: Rect) {
  return Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height;
}

function rectangle(node: Rect, pad: number) {
  return { x: node.x - pad, y: node.y - pad, width: node.width + 2 * pad, height: node.height + 2 * pad };
}

type Side = "left" | "right" | "top" | "bottom";
type Port = { tip: BoardPoint; outside: BoardPoint; side: Side };

function port(node: Rect, side: Side, centerline: number): Port {
  if (side === "left" || side === "right") {
    const x = side === "left" ? node.x : node.x + node.width;
    const y = clampPort(centerline, node.y, node.height);
    return { tip: { x, y }, outside: { x: x + (side === "left" ? -CLEARANCE : CLEARANCE), y }, side };
  }
  const x = clampPort(centerline, node.x, node.width);
  const y = side === "top" ? node.y : node.y + node.height;
  return { tip: { x, y }, outside: { x, y: y + (side === "top" ? -CLEARANCE : CLEARANCE) }, side };
}

function pair(from: Rect, to: Rect, axis: "x" | "y", offset: number): [Port, Port] {
  const a = center(from);
  const b = center(to);
  if (axis === "x") {
    const y = Math.min(from.height, to.height) === from.height ? a.y : b.y;
    return [port(from, a.x <= b.x ? "right" : "left", y + offset), port(to, a.x <= b.x ? "left" : "right", y + offset)];
  }
  return [port(from, a.y <= b.y ? "bottom" : "top", a.x + offset), port(to, a.y <= b.y ? "top" : "bottom", b.x + offset)];
}

function elbow(a: BoardPoint, b: BoardPoint, axis: "x" | "y", track: number) {
  return axis === "x" ? [a, { x: track, y: a.y }, { x: track, y: b.y }, b] : [a, { x: a.x, y: track }, { x: b.x, y: track }, b];
}

function clearPath(points: BoardPoint[], obstacles: Rect[]) {
  return points.slice(1).every((end, i) => !obstacles.some((box) => intersects(points[i], end, box)));
}

function route(from: PlacedNode, to: PlacedNode, nodes: PlacedNode[], offset: number, fanIn: boolean) {
  const others = nodes.filter((node) => node !== from && node !== to).map((node) => rectangle(node, CLEARANCE));
  const obstacles = [...others, rectangle(from, CLEARANCE)];
  if (to !== from) obstacles.push(rectangle(to, CLEARANCE));
  if (fanIn && from.y + from.height + 2 * CLEARANCE < to.y) {
    const side = from.x + from.width + CLEARANCE < to.x ? "left" : to.x + to.width + CLEARANCE < from.x ? "right" : undefined;
    if (side) {
      const start = port(from, "bottom", center(from).x + offset);
      const end = port(to, side, center(to).y + offset);
      const corner = { x: start.outside.x, y: end.outside.y };
      if (
        clearPath([start.outside, corner, end.outside], obstacles) &&
        clearPath([start.tip, start.outside], others) &&
        clearPath([end.outside, end.tip], others)
      ) {
        return simplify([start.tip, corner, end.tip]);
      }
    }
  }
  const vertical = from.y + from.height + 2 * CLEARANCE <= to.y || to.y + to.height + 2 * CLEARANCE <= from.y;
  const firstAxis = vertical ? "y" : "x";
  const secondAxis = vertical ? "x" : "y";

  const ports =
    from === to
      ? [[port(from, "right", center(from).y + offset), port(to, "bottom", center(to).x + offset)] as const]
      : [pair(from, to, firstAxis, offset), pair(from, to, secondAxis, offset)];
  let best: BoardPoint[] | undefined;
  let bestCost = Infinity;
  for (const [start, end] of ports) {
    if (!clearPath([start.tip, start.outside], others) || !clearPath([end.outside, end.tip], others)) continue;
    const a = start.outside;
    const b = end.outside;
    const preference = start.side === "left" || start.side === "right" ? "x" : "y";
    const direct = elbow(a, b, preference, (a[preference] + b[preference]) / 2);
    if (clearPath(direct, obstacles) && start === ports[0][0]) {
      return simplify([start.tip, ...direct, end.tip]);
    }

    const candidates: BoardPoint[][] = [];
    for (const axis of ["x", "y"] as const) {
      const size = axis === "x" ? "width" : "height";
      const middle = (a[axis] + b[axis]) / 2;
      const tracks = new Set([middle, ...obstacles.flatMap((box) => [box[axis], box[axis] + box[size]])]);
      for (const track of tracks) candidates.push(elbow(a, b, axis, track));
    }
    candidates.push(...outerDetours(a, b, obstacles));
    for (const path of candidates) {
      if (!clearPath(path, obstacles)) continue;
      const points = simplify([start.tip, ...path, end.tip]);
      const cost = points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0) + BEND_COST * points.length;
      if (cost < bestCost) {
        best = points;
        bestCost = cost;
      }
    }
  }
  const [start, end] = ports[0];
  return best ?? simplify([start.tip, ...elbow(start.outside, end.outside, firstAxis, (start.outside[firstAxis] + end.outside[firstAxis]) / 2), end.tip]);
}

function outerDetours(a: BoardPoint, b: BoardPoint, boxes: Rect[]): BoardPoint[][] {
  const left = Math.min(a.x, b.x, ...boxes.map((box) => box.x));
  const right = Math.max(a.x, b.x, ...boxes.map((box) => box.x + box.width));
  const top = Math.min(a.y, b.y, ...boxes.map((box) => box.y));
  const bottom = Math.max(a.y, b.y, ...boxes.map((box) => box.y + box.height));
  return [left, right].flatMap((x) =>
    [top, bottom].flatMap((y) => [
      [a, { x, y: a.y }, { x, y }, { x: b.x, y }, b],
      [a, { x: a.x, y }, { x, y }, { x, y: b.y }, b],
    ]),
  );
}

function placeLabel(text: string, points: BoardPoint[], boxes: Rect[]): Rect {
  const width = Math.min(224, Math.max(44, Array.from(text).length * 11 + 16));
  const segments = points
    .slice(1)
    .map((b, i) => {
      const a = points[i];
      return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, horizontal: a.y === b.y, length: distance(a, b) };
    })
    .sort((a, b) => b.length - a.length);
  const candidates = segments
    .flatMap(({ mid, horizontal }) =>
      horizontal
        ? [
            { x: mid.x - width / 2, y: mid.y - LABEL_HEIGHT - 4 },
            { x: mid.x - width / 2, y: mid.y + 4 },
          ]
        : [
            { x: mid.x + 6, y: mid.y - LABEL_HEIGHT / 2 },
            { x: mid.x - width - 6, y: mid.y - LABEL_HEIGHT / 2 },
          ],
    )
    .map((point) => ({ ...point, width, height: LABEL_HEIGHT }));
  return candidates.find((box) => !boxes.some((other) => intersects(box, { x: box.x + box.width, y: box.y + box.height }, other))) ?? candidates[0];
}

export function routeBoardEdges(edges: BoardEdge[], placed: Map<string, PlacedNode>): RoutedEdge[] {
  const nodes = [...placed.values()];
  const parallels = new Map<string, BoardEdge[]>();
  const sources = new Map<string, Set<string>>();
  const pairKey = (edge: BoardEdge) => JSON.stringify([edge.from, edge.to].sort());
  for (const edge of edges) {
    const key = pairKey(edge);
    const list = parallels.get(key) ?? [];
    list.push(edge);
    parallels.set(key, list);
    if (edge.from !== edge.to) {
      const incoming = sources.get(edge.to) ?? new Set<string>();
      incoming.add(edge.from);
      sources.set(edge.to, incoming);
    }
  }
  const labels: Rect[] = [];
  return edges.flatMap((edge) => {
    const from = placed.get(edge.from);
    const to = placed.get(edge.to);
    if (!from || !to) return [];
    const related = parallels.get(pairKey(edge))!;
    const offset = (related.indexOf(edge) - (related.length - 1) / 2) * 10;
    const points = route(from, to, nodes, offset, (sources.get(edge.to)?.size ?? 0) > 1);
    const label = edge.label && points.length > 1 ? placeLabel(edge.label, points, [...nodes, ...labels]) : undefined;
    if (label) labels.push(label);
    return [{ edge, points, label }];
  });
}
