import type { Board, BoardEdge, BoardGroup, BoardNode, BoardPoint } from "../model/board";
import type { PlacedNode, Rect } from "../model/placement";
import { type RoutedEdge, routeBoardEdges } from "./routing";

export type PlacedGroup = BoardGroup & Rect;
export type BoardLayout = { nodes: PlacedNode[]; groups: PlacedGroup[]; edges: RoutedEdge[]; bounds: Rect };

const COLUMN_GAP = 24;
const ROW_GAP = 60;
const SIDE_GAP = 76;
const GROUP_PAD = 16;
const BOARD_PAD = 24;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a: { id: string }, b: { id: string }) => compare(a.id, b.id);
const middleX = (rect: Rect) => rect.x + rect.width / 2;

export function overlaps(a: Rect, b: Rect, gap = 0): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

export function boundsOf(rects: Rect[], inset: number): Rect {
  if (!rects.length) return { x: 0, y: 0, width: 1, height: 1 };
  const x = Math.min(...rects.map((rect) => rect.x)) - inset;
  const y = Math.min(...rects.map((rect) => rect.y)) - inset;
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) + inset - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) + inset - y,
  };
}

function nodeSize(node: BoardNode, prominent: boolean) {
  if (node.kind === "note") return { width: 156, height: 104 };
  if (prominent) return { width: 174, height: 126 };
  const longLabel = Array.from(node.label).length > 20;
  return { width: longLabel ? 156 : 128, height: node.note ? 92 : longLabel ? 70 : 52 };
}

function ranks(nodes: BoardNode[], incoming: Map<string, string[]>, outgoing: Map<string, string[]>) {
  const remaining = new Map(nodes.map((node) => [node.id, incoming.get(node.id)!.length]));
  const rank = new Map(nodes.map((node) => [node.id, 0]));
  while (remaining.size) {
    const next = [...remaining.keys()].sort(
      (a, b) => remaining.get(a)! - remaining.get(b)! || outgoing.get(b)!.length - outgoing.get(a)!.length || compare(a, b),
    )[0];
    const layer = rank.get(next)!;
    remaining.delete(next);
    for (const id of outgoing.get(next)!) {
      if (!remaining.has(id)) continue;
      remaining.set(id, remaining.get(id)! - 1);
      rank.set(id, Math.max(rank.get(id)!, layer + 1));
    }
  }
  return rank;
}

type Satellite = { node: BoardNode; parent?: string; side: -1 | 1 };

function satellitesOf(nodes: BoardNode[], edges: BoardEdge[]): Satellite[] {
  const core = new Set(nodes.filter((node) => node.kind !== "external" && node.kind !== "note").map((node) => node.id));
  if (!core.size) return [];
  const result: Satellite[] = [];
  for (const node of nodes) {
    const incident = edges.filter((edge) => edge.from === node.id || edge.to === node.id);
    const neighbors = new Set(incident.map((edge) => (edge.from === node.id ? edge.to : edge.from)));
    const parent = [...neighbors][0];
    if (node.group || neighbors.size > 1 || (parent && !core.has(parent))) continue;
    if (node.kind === "external") {
      result.push({ node, parent, side: -1 });
    } else if ((node.kind === "note" && !parent) || (incident.length && incident.every((edge) => edge.to === node.id && edge.relation === "resource"))) {
      result.push({ node, parent, side: 1 });
    }
  }
  const peripheral = new Set(result.map((entry) => entry.node.id));
  return result.filter((entry) => !entry.parent || !peripheral.has(entry.parent));
}

export function layoutBoard(board: Board, previous?: BoardLayout): BoardLayout {
  const ordered = [...board.nodes].sort(byId);
  const edges = [...board.edges].sort(byId);
  const degree = new Map(ordered.map((node) => [node.id, 0]));
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  const prominent = new Set(ordered.filter((node) => (node.kind ?? "service") === "service" && degree.get(node.id)! >= 5).map((node) => node.id));
  const sizes = new Map(ordered.map((node) => [node.id, nodeSize(node, prominent.has(node.id))]));

  const placed = new Map<string, PlacedNode>();
  function record(node: BoardNode, point: BoardPoint, pinned: boolean) {
    const { x, y } = point;
    placed.set(node.id, { x, y, ...sizes.get(node.id)!, node, pinned, isolated: !degree.get(node.id), prominent: prominent.has(node.id) });
  }

  const pins = new Map(board.positions?.map((point) => [point.id, point]));
  const previousNodes = new Map(previous?.nodes.map((item) => [item.node.id, item]));
  for (const node of ordered) {
    const pin = pins.get(node.id);
    if (pin) record(node, pin, true);
  }

  function clear(rect: Rect) {
    return [...placed.values()].every((other) => !overlaps(rect, other, COLUMN_GAP));
  }

  for (const node of ordered) {
    const old = previousNodes.get(node.id);
    const size = sizes.get(node.id)!;
    if (!placed.has(node.id) && old && !old.pinned && old.node.group === node.group && old.width === size.width && old.height === size.height && clear(old)) {
      record(node, old, false);
    }
  }

  function place(node: BoardNode, x: number, y: number, axis: "x" | "y", direction: -1 | 1) {
    if (placed.has(node.id)) return;
    const rect = { x, y, ...sizes.get(node.id)! };
    const size = axis === "x" ? "width" : "height";
    for (const other of [...placed.values()].sort((a, b) => direction * (a[axis] - b[axis]))) {
      if (overlaps(rect, other, COLUMN_GAP)) {
        rect[axis] = direction === 1 ? other[axis] + other[size] + COLUMN_GAP : other[axis] - rect[size] - COLUMN_GAP;
      }
    }
    record(node, rect, false);
  }

  const satellites = satellitesOf(ordered, edges);
  const peripheral = new Set(satellites.map((entry) => entry.node.id));
  const core = ordered.filter((node) => !peripheral.has(node.id));
  const incoming = new Map(core.map((node) => [node.id, [] as string[]]));
  const outgoing = new Map(core.map((node) => [node.id, [] as string[]]));
  for (const { from, to } of edges) {
    if (!incoming.has(to) || !outgoing.has(from) || from === to || outgoing.get(from)!.includes(to)) continue;
    incoming.get(to)!.push(from);
    outgoing.get(from)!.push(to);
  }
  const layers: BoardNode[][] = [];
  for (const [id, layer] of ranks(core, incoming, outgoing)) {
    (layers[layer] ??= []).push(core.find((node) => node.id === id)!);
  }

  let y = 0;
  for (const row of layers) {
    function anchor(node: BoardNode) {
      const parents = incoming
        .get(node.id)!
        .map((id) => placed.get(id))
        .filter((item) => item !== undefined);
      if (!parents.length) return undefined;
      return parents.reduce((sum, item) => sum + middleX(item), 0) / parents.length;
    }
    row.sort((a, b) => compare(a.group ?? "", b.group ?? "") || (anchor(a) ?? 0) - (anchor(b) ?? 0) || byId(a, b));

    const gap = row.length <= 3 && row.every((node) => node.kind === "client") ? SIDE_GAP * 2 : COLUMN_GAP;
    const totalWidth = row.reduce((width, node) => width + sizes.get(node.id)!.width, gap * (row.length - 1));
    const height = Math.max(...row.map((node) => sizes.get(node.id)!.height));
    const anchors = row.map(anchor).filter((value) => value !== undefined);
    const center = anchors.length ? anchors.reduce((sum, value) => sum + value, 0) / anchors.length : 0;
    let x = center - totalWidth / 2;
    for (const node of row) {
      const size = sizes.get(node.id)!;
      place(node, x, y + (height - size.height) / 2, "x", 1);
      x += size.width + gap;
    }
    y += height + ROW_GAP;
  }

  const frame = boundsOf(
    core.map((node) => placed.get(node.id)!),
    0,
  );
  const lanes = new Map<string, number>();
  for (const { node, parent, side } of satellites.filter((entry) => entry.parent)) {
    const anchor = placed.get(parent!)!;
    const size = sizes.get(node.id)!;
    const key = `${parent}:${side}`;
    const top = lanes.get(key) ?? anchor.y + Math.max(0, (anchor.height - 2 * size.height - COLUMN_GAP) / 2);
    const x = side === -1 ? anchor.x - SIDE_GAP - size.width : anchor.x + anchor.width + SIDE_GAP;
    place(node, x, top, "y", 1);
    const box = placed.get(node.id)!;
    if (!box.pinned) lanes.set(key, box.y + box.height + COLUMN_GAP);
  }
  for (const { node, side } of satellites.filter((entry) => !entry.parent)) {
    const companion = satellites.find((entry) => entry.side === side && entry.parent);
    const anchor = companion && placed.get(companion.node.id);
    const size = sizes.get(node.id)!;
    const x = anchor
      ? side < 0
        ? anchor.x + anchor.width - size.width
        : anchor.x
      : side < 0
        ? frame.x - SIDE_GAP - size.width
        : frame.x + frame.width + SIDE_GAP;
    const top = anchor ? anchor.y - COLUMN_GAP - size.height : frame.y + ROW_GAP;
    place(node, x, top, "y", side);
  }

  const nodes = [...placed.values()];
  const groups = [...(board.groups ?? [])].sort(byId).flatMap((group) => {
    const members = nodes.filter((item) => item.node.group === group.id);
    if (!members.length) return [];
    const rect = boundsOf(members, GROUP_PAD);
    return [{ ...group, ...rect, height: rect.height + GROUP_PAD }];
  });
  const paths = routeBoardEdges(edges, placed);
  const edgePoints = paths.flatMap((edge) => edge.points.map((point) => ({ ...point, width: 0, height: 0 })));
  const labels = paths.flatMap((edge) => (edge.label ? [edge.label] : []));
  return { nodes, groups, edges: paths, bounds: boundsOf([...nodes, ...groups, ...edgePoints, ...labels], BOARD_PAD) };
}
