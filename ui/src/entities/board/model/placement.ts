import type { BoardNode, BoardPoint } from "./board";

export type Rect = BoardPoint & { width: number; height: number };
export type PlacedNode = Rect & { node: BoardNode; pinned: boolean; isolated: boolean; prominent: boolean };
