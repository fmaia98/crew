export type BoardPoint = { x: number; y: number };
export type BoardNodeKind = "service" | "store" | "client" | "queue" | "external" | "note";

export type BoardNode = {
  id: string;
  label: string;
  kind?: BoardNodeKind;
  group?: string;
  note?: string;
};

export type BoardEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: "solid" | "dashed";
  direction?: "forward" | "both";
  relation?: "flow" | "resource";
};

export type BoardGroup = { id: string; label: string };

export type Board = {
  nodes: BoardNode[];
  edges: BoardEdge[];
  groups?: BoardGroup[];
  strokes?: { points: BoardPoint[] }[];
  positions?: (BoardPoint & { id: string })[];
};
