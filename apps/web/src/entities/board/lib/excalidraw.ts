import type { Board, BoardPoint } from "../model/board";
import type { Rect } from "../model/placement";
import type { BoardLayout } from "./layout";

export function excalidrawScene(
  board: Board,
  layout: BoardLayout,
  style: "sketch" | "clean",
  { ink, paper, noteFill }: { ink: string; paper: string; noteFill: string },
) {
  const fontFamily = style === "sketch" ? 1 : 2;
  let nextSeed = 1;

  function element(id: string, type: string, { x, y, width, height }: Rect, groupIds: string[] = []) {
    return {
      id,
      type,
      x,
      y,
      width,
      height,
      groupIds,
      strokeColor: ink,
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: style === "sketch" ? 1 : 0,
      opacity: 100,
      angle: 0,
      roundness: null,
      seed: nextSeed++,
      version: 1,
      versionNonce: 0,
      index: null,
      updated: 0,
      isDeleted: false,
      locked: false,
      frameId: null,
      boundElements: null,
      link: null,
    };
  }

  function label(id: string, text: string, rect: Rect, fontSize: number, groupIds?: string[]) {
    return {
      ...element(id, "text", rect, groupIds),
      text,
      originalText: text,
      fontSize,
      fontFamily,
      textAlign: "center",
      verticalAlign: "top",
      containerId: null,
      autoResize: false,
      lineHeight: 1.25,
    };
  }

  function path(id: string, type: "arrow" | "freedraw", points: BoardPoint[]) {
    const { x, y } = points[0];
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    return { ...element(id, type, { x, y, width, height }), points: points.map((point) => [point.x - x, point.y - y]) };
  }

  const groups = layout.groups.flatMap((group) => [
    { ...element(`group:${group.id}`, "rectangle", group), strokeStyle: "dashed" },
    label(
      `group-label:${group.id}`,
      group.label,
      {
        x: group.x,
        y: group.y + group.height - 20,
        width: group.width,
        height: 18,
      },
      12,
    ),
  ]);
  const edges = layout.edges
    .filter((route) => route.points.length >= 2)
    .map(({ edge, points }) => ({
      ...path(`edge:${edge.id}`, "arrow", points),
      startBinding: null,
      endBinding: null,
      endArrowhead: "arrow",
      elbowed: false,
      startArrowhead: edge.direction === "both" ? "arrow" : null,
      strokeStyle: edge.style ?? "solid",
    }));
  const nodes = layout.nodes.flatMap(({ node, ...rect }) => {
    const group = [`package:${node.id}`];
    const note = node.kind === "note";
    const fontSize = note ? 16 : 14;
    const text = node.note ? `${node.label}\n${node.note}` : node.label;
    const padding = 8;
    const width = rect.width - padding * 2;
    const lines = text.split("\n").reduce((count, line) => count + Math.max(1, Math.ceil((Array.from(line).length * fontSize * 0.55) / width)), 0);
    const height = lines * fontSize * 1.25;
    return [
      { ...element(`node:${node.id}`, "rectangle", rect, group), backgroundColor: note ? noteFill : paper },
      label(`node-label:${node.id}`, text, { x: rect.x + padding, y: rect.y + Math.max(padding, (rect.height - height) / 2), width, height }, fontSize, group),
    ];
  });
  const edgeLabels = layout.edges.flatMap(({ edge, label: rect }) => (rect && edge.label ? [label(`edge-label:${edge.id}`, edge.label, rect, 14)] : []));
  const strokes = (board.strokes ?? [])
    .filter((stroke) => stroke.points.length >= 2)
    .map(({ points }, i) => ({
      ...path(`stroke:${i}`, "freedraw", points),
      pressures: [],
      simulatePressure: true,
      strokeOptions: { variability: "constant", streamline: 0 },
    }));
  return {
    type: "excalidraw",
    version: 2,
    source: "Crew",
    elements: [...groups, ...edges, ...nodes, ...edgeLabels, ...strokes],
    appState: { viewBackgroundColor: paper },
    files: {},
  };
}
