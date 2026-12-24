import { describe, expect, test } from "bun:test";
import data from "../../../../../verify/fixtures/crew-board.json";
import type { Board } from "../model/board";
import { type BoardLayout, layoutBoard, overlaps } from "./layout";

const crew = data as Board;

function node(layout: BoardLayout, id: string) {
  return layout.nodes.find((item) => item.node.id === id)!;
}

function expectNoOverlaps(layout: BoardLayout) {
  for (const [index, item] of layout.nodes.entries()) {
    const collision = layout.nodes.slice(index + 1).find((other) => overlaps(item, other));
    expect(collision?.node.id).toBeUndefined();
  }
}

function expectClearRoutes(layout: BoardLayout) {
  for (const { edge, points } of layout.edges) {
    expect(points.length).toBeGreaterThanOrEqual(2);
    const obstacles = layout.nodes.filter((item) => item.node.id !== edge.from && item.node.id !== edge.to);
    for (const [i, end] of points.slice(1).entries()) {
      const start = points[i];
      expect(end.x === start.x || end.y === start.y).toBe(true);
      const segment = {
        x: Math.min(start.x, end.x),
        y: Math.min(start.y, end.y),
        width: Math.abs(end.x - start.x),
        height: Math.abs(end.y - start.y),
      };
      expect(obstacles.find((item) => overlaps(segment, item))?.node.id).toBeUndefined();
    }
  }
}

describe("architecture board layout", () => {
  test("lays out the C1 architecture without pinned coordinates", () => {
    const layout = layoutBoard(crew);
    expectNoOverlaps(layout);
    expect(layout.nodes).toHaveLength(16);
    expect(layout.edges).toHaveLength(13);
    expectClearRoutes(layout);
    const yard = node(layout, "yardd");
    const web = node(layout, "web");
    expect(node(layout, "mac").y).toBeLessThan(web.y);
    expect(node(layout, "iphone").y).toBeLessThan(web.y);
    expect(web.y).toBeLessThan(yard.y);
    expect(node(layout, "hub").x + node(layout, "hub").width).toBeLessThan(yard.x);
    expect(node(layout, "events").x).toBeGreaterThan(yard.x + yard.width);
    const engines = ["claude", "codex", "opencode", "grok", "gemini"];
    const paths = engines.map((id) => layout.edges.find(({ edge }) => edge.id === id)!.points);
    const trunk = paths[0][0];
    for (const [i, id] of engines.entries()) {
      expect(node(layout, id).y).toBe(node(layout, "claude").y);
      expect(node(layout, id).y).toBeGreaterThan(yard.y + yard.height);
      expect(paths[i][0]).toEqual(trunk);
    }
    const group = layout.groups.find((item) => item.id === "harnesses")!;
    expect(group.y).toBeLessThan(node(layout, "claude").y);
    expect(group.y + group.height).toBeGreaterThan(node(layout, "sdk").y + node(layout, "sdk").height);
    expect(node(layout, "sdk").x).toBe(node(layout, "claude").x);
  });

  test("reordering the input leaves geometry and paths identical", () => {
    const reordered = { ...crew, nodes: [...crew.nodes].reverse(), edges: [...crew.edges].reverse() };
    expect(layoutBoard(reordered)).toEqual(layoutBoard(crew));
  });

  test("keeps user positions and flows new nodes around the existing drawing", () => {
    const prior = layoutBoard(crew);
    const occupied = node(prior, "web");
    const pin = { id: "yardd", x: occupied.x, y: occupied.y };
    const revised: Board = {
      ...crew,
      nodes: [...crew.nodes, { id: "logs", label: "Log shipping" }],
      edges: [...crew.edges, { id: "ship-logs", from: "yardd", to: "logs", relation: "resource" }],
      positions: [pin],
    };
    const layout = layoutBoard(revised, prior);
    expectNoOverlaps(layout);
    expect(node(layout, "yardd")).toMatchObject({ x: pin.x, y: pin.y, pinned: true });
    expect(node(layout, "codex")).toEqual(node(prior, "codex"));
    expect(node(layout, "web").x).not.toBe(occupied.x);
    expect(node(layoutBoard(revised), "yardd")).toMatchObject({ x: pin.x, y: pin.y, pinned: true });
  });

  test("routes around pinned obstacles and keeps return and self edges", () => {
    const layout = layoutBoard({
      nodes: [
        { id: "a", label: "A" },
        { id: "block", label: "Pinned" },
        { id: "b", label: "B" },
      ],
      edges: [
        { id: "forward", from: "a", to: "b", label: "request" },
        { id: "return", from: "b", to: "a", style: "dashed" },
        { id: "self", from: "a", to: "a" },
      ],
      positions: [
        { id: "a", x: 0, y: 0 },
        { id: "block", x: 180, y: 0 },
        { id: "b", x: 360, y: 0 },
      ],
    });
    expect(layout.edges.every(({ points }) => points.length > 2)).toBe(true);
    expectClearRoutes(layout);
    expect(layout.edges[0].points).not.toEqual([...layout.edges[1].points].reverse());
    expect(layout.edges[0].label).toBeDefined();
  });

  test("handles cycles, empty boards and isolated nodes", () => {
    const empty = layoutBoard({ nodes: [], edges: [] });
    expect(empty.nodes).toEqual([]);
    expect(empty.bounds.width).toBeGreaterThan(0);
    const cycle = layoutBoard({
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
        { id: "off", label: "Offline" },
      ],
      edges: [
        { id: "ab", from: "a", to: "b" },
        { id: "ba", from: "b", to: "a" },
      ],
    });
    expectNoOverlaps(cycle);
    expect(cycle.edges).toHaveLength(2);
    expect(node(cycle, "off").isolated).toBe(true);
  });
});
