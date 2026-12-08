import type { parse, StateModel } from "pele";
import type { Board, BoardEdge } from "./model";

export const mermaidLimits = { limit: 1_000_000, outputLimit: 8_000_000, maxEdges: 10_000 };

type DraftEdge = Omit<BoardEdge, "id">;
type StateStatement = Extract<StateModel["rootDoc"][number], { stmt: "state" }>;

function boardLabel(value: string | undefined, fallback: string) {
  return Array.from(value?.trim() || fallback).slice(0, 160).join("");
}

function addStateGraph(doc: StateModel["rootDoc"], nodes: Map<string, string>, edges: DraftEdge[]) {
  function addState(state: StateStatement) {
    const description = [state.description].flat().join(" ").replace(/^:\s*/, "").trim();
    const label = state.start === true ? "Start" : state.start === false ? "End" : description;
    if (label || !nodes.has(state.id)) nodes.set(state.id, boardLabel(label, state.id));
  }

  // The model's states and relations indices only describe the root level.
  for (const statement of doc) {
    if (typeof statement === "string") continue;
    if (statement.stmt === "state") {
      if (statement.type !== "divider") addState(statement);
      if (statement.doc) addStateGraph(statement.doc, nodes, edges);
    } else if (statement.stmt === "relation") {
      addState(statement.state1);
      addState(statement.state2);
      edges.push({
        from: statement.state1.id,
        to: statement.state2.id,
        label: boardLabel(statement.description, ""),
      });
    }
  }
}

export function boardGraphFromMermaid(diagram: ReturnType<typeof parse>): Board {
  const nodes = new Map<string, string>();
  const edges: DraftEdge[] = [];

  switch (diagram.type) {
    case "flowchart":
      for (const [id, node] of diagram.nodes) nodes.set(id, boardLabel(node.text, id));
      for (const edge of diagram.edges) {
        edges.push({ from: edge.start, to: edge.end, label: boardLabel(edge.text, ""),
          style: edge.stroke === "dotted" ? "dashed" : undefined });
      }
      break;
    case "sequence":
      for (const [id, actor] of diagram.actors) nodes.set(id, boardLabel(actor.description, id));
      for (const message of diagram.messages) {
        if (message.from && message.to && typeof message.message === "string") {
          edges.push({ from: message.from, to: message.to, label: boardLabel(message.message, "") });
        }
      }
      break;
    case "state":
      addStateGraph(diagram.rootDoc, nodes, edges);
      break;
    default:
      throw new Error("Open as board supports flowcharts, sequence diagrams and state diagrams.");
  }

  const ids = new Map(Array.from(nodes.keys(), (id, index) => [id, `node-${index + 1}`] as const));
  return {
    nodes: Array.from(nodes, ([id, label]) => ({ id: ids.get(id)!, label })),
    edges: edges.flatMap(({ from, to, label, style }, index) => {
      const start = ids.get(from), end = ids.get(to);
      return start && end ? [{ id: `edge-${index + 1}`, from: start, to: end, label: label || undefined, style }] : [];
    }),
  };
}
