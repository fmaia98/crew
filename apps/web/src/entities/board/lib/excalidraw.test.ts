import { expect, test } from "bun:test";
import type { Board } from "../model/board";
import { excalidrawScene } from "./excalidraw";
import { layoutBoard } from "./layout";

test("exports pins, edge direction and strokes as editable scene elements", () => {
  const board: Board = {
    nodes: [
      { id: "api", label: "API" },
      { id: "db", label: "Database" },
    ],
    edges: [{ id: "query", from: "api", to: "db", direction: "both", style: "dashed" }],
    positions: [{ id: "api", x: -20, y: 50 }],
    strokes: [
      {
        points: [
          { x: -10, y: 4 },
          { x: -25, y: 9 },
        ],
      },
    ],
  };
  const { type, version, elements } = excalidrawScene(board, layoutBoard(board), "clean", {
    ink: "black",
    paper: "white",
    noteFill: "yellow",
  });
  expect({ type, version }).toEqual({ type: "excalidraw", version: 2 });
  expect(elements.find((e) => e.id === "node:api")).toMatchObject({ type: "rectangle", x: -20, y: 50, roughness: 0 });
  expect(elements.find((e) => e.id === "edge:query")).toMatchObject({
    type: "arrow",
    startArrowhead: "arrow",
    endArrowhead: "arrow",
    strokeStyle: "dashed",
  });
  expect(elements.find((e) => e.id === "stroke:0")).toMatchObject({
    type: "freedraw",
    x: -10,
    y: 4,
    points: [
      [0, 0],
      [-15, 5],
    ],
  });
});
