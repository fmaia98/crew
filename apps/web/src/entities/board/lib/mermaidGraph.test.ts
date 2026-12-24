import { expect, test } from "bun:test";
import { parse } from "pele";
import { mermaidLimits } from "@/shared/config";
import { boardGraphFromMermaid } from "./mermaidGraph";

test("shared Mermaid conversion preserves nested states and their transitions", () => {
  const graph = boardGraphFromMermaid(
    parse(
      `stateDiagram-v2
    [*] --> Online
    state Online {
      [*] --> Ready
      Ready --> Replay: reconnect
    }
    Online --> [*]`,
      mermaidLimits,
    ),
  );
  const ready = graph.nodes.find((node) => node.label === "Ready");
  const replay = graph.nodes.find((node) => node.label === "Replay");
  expect(ready && replay).toBeTruthy();
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from: ready?.id,
      to: replay?.id,
      label: "reconnect",
    }),
  );
  expect(graph.nodes.every((node) => /^node-\d+$/.test(node.id))).toBe(true);
});

test("flowchart arrows keep labels and dashed strokes", () => {
  const graph = boardGraphFromMermaid(parse("flowchart TD\nA[Client] -. handshake .-> B[Host]", mermaidLimits));
  expect(graph.nodes.map((node) => node.label)).toEqual(["Client", "Host"]);
  expect(graph.edges[0]).toMatchObject({ from: graph.nodes[0].id, to: graph.nodes[1].id, label: "handshake", style: "dashed" });
});
