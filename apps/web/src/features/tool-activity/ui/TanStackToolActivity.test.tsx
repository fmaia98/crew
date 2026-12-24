import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ToolItem } from "@/shared/api";
import { buildChatUIHost, entriesToUIMessage, toToolCallState } from "../lib/adapter";
import { LifecyclePill, TanStackPartsDeck } from "./TanStackToolActivity";

const mkTool = (over: Partial<ToolItem> = {}): ToolItem => ({
  kind: "tool",
  key: "e1",
  itemId: "t1",
  toolKind: "command",
  title: "Ran",
  detail: "cargo test",
  state: "running",
  ...over,
});

describe("TanStack AI adapter", () => {
  test("maps tool lifecycle states to TanStack AI ToolCallState", () => {
    expect(toToolCallState(mkTool({ state: "running" }))).toBe("input-streaming");
    expect(toToolCallState(mkTool({ state: "running", asked: "waiting" }))).toBe("approval-requested");
    expect(toToolCallState(mkTool({ state: "ok" }))).toBe("complete");
    expect(toToolCallState(mkTool({ state: "failed" }))).toBe("error");
    expect(toToolCallState(mkTool({ state: "failed", asked: "denied" }))).toBe("error");
  });

  test("pairs completed tools with ToolResultPart and converts subagents into SubagentHandle", () => {
    const sub = mkTool({
      key: "a1",
      itemId: "agent-1",
      toolKind: "other",
      title: "Agent",
      detail: "Survey the repo",
      agent: "general-purpose",
      state: "ok",
      ms: 2_000,
      output: "All good",
      steps: [mkTool({ key: "c1", itemId: "child-1", toolKind: "read", title: "Read", detail: "README.md", state: "ok" })],
    });
    const msg = entriesToUIMessage("m1", [
      { kind: "reasoning", key: "r1", itemId: "r1", text: "**Plan**\nCheck files", streaming: false },
      mkTool({ key: "e1", itemId: "t1", state: "ok", output: "ok" }),
      sub,
    ]);
    expect(msg.parts.map((p) => p.type)).toEqual(["activity", "tool-call", "tool-result", "subagent"]);

    const host = buildChatUIHost("m1", [sub], false);
    expect(host.subagents).toHaveLength(1);
    expect(host.subagents[0]?.name).toBe("subagent");
    expect(host.subagents[0]?.messages).toHaveLength(1);
  });
});

describe("TanStack AI createChatUI components", () => {
  test("TanStackPartsDeck renders typed command, read, reasoning, and subagent cards through createChatUI", () => {
    const html = renderToStaticMarkup(
      <TanStackPartsDeck
        id="deck-1"
        entries={[
          { kind: "reasoning", key: "r1", itemId: "r1", text: "**Checking tests**\nLooking closely", streaming: true },
          mkTool({ key: "e1", itemId: "t1", toolKind: "command", detail: "bun test", state: "ok", output: "679 pass" }),
          mkTool({ key: "e2", itemId: "t2", toolKind: "read", title: "Read", detail: "src/app.tsx", state: "running" }),
          mkTool({
            key: "a1",
            itemId: "a1",
            toolKind: "other",
            title: "Agent",
            detail: "Survey repo",
            agent: "general-purpose",
            state: "ok",
            ms: 2_000,
            steps: [mkTool({ key: "c1", itemId: "c1", toolKind: "read", title: "Read", detail: "README.md", state: "ok" })],
          }),
        ]}
        running
      />,
    );
    expect(html).toContain("tsai-deck");
    expect(html).toContain("Thinking");
    expect(html).toContain("Checking tests");
    expect(html).toContain("$ bun test");
    expect(html).toContain("Done");
    expect(html).toContain("src/app.tsx");
    expect(html).toContain("Running");
    expect(html).toContain("Survey repo");
    expect(html).toContain("general-purpose");
    expect(html).toContain("1 step");
  });

  test("TanStackPartsDeck preserves approval-waiting, denied, and not-answered labels", () => {
    const html = renderToStaticMarkup(
      <TanStackPartsDeck
        id="deck-approval"
        entries={[
          mkTool({ key: "w1", itemId: "w1", toolKind: "edit", title: "Edited", detail: "notes.txt", state: "running", asked: "waiting" }),
          mkTool({ key: "d1", itemId: "d1", toolKind: "edit", title: "Edited", detail: "a.txt", state: "failed", asked: "denied" }),
          mkTool({ key: "u1", itemId: "u1", toolKind: "other", title: "Asked", detail: "Which database", state: "failed", asked: "unanswered" }),
        ]}
      />,
    );
    expect(html).toContain("Waiting to edit");
    expect(html).toContain("waiting");
    expect(html).toContain("Did not edit");
    expect(html).toContain("denied");
    expect(html).toContain("not answered");
    expect(html).not.toContain('class="bad');

    const pillHtml = renderToStaticMarkup(<LifecyclePill state="failed" label="Failed step" />);
    expect(pillHtml).toContain("tsai-pill-failed");
    expect(pillHtml).toContain("Failed step");
  });
});
