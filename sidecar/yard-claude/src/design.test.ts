import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createDesign, type DesignLine, designAvailable, designPrompt } from "./design";

const REAL = readFileSync(new URL("./design.fixture.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const run = (messages: unknown[]) => {
  const d = createDesign();
  return messages.flatMap((m) => d.message(m));
};

describe("design stream", () => {
  test("a real turn gives the project's link once and the published files", () => {
    const lines = run(REAL);
    expect(lines).toEqual<DesignLine[]>([
      { type: "design", link: { url: "https://claude.ai/artifact/9J5xrVtFhhJTZw5tqUyH8z", title: "Hello", updatedAt: "2026-12-05T22:24:59.570Z" } },
      { type: "design", link: { url: "https://claude.ai/artifact/9J5xrVtFhhJTZw5tqUyH8z", title: "Hello", updatedAt: "2026-12-05T22:25:11.277Z" } },
      { type: "design", published: { url: "https://claude.ai/artifact/9J5xrVtFhhJTZw5tqUyH8z", version: "1796509510-d63d" } },
    ]);
  });

  test("a refused publish changed nothing, so it is not reported", () => {
    const lines = run([
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", id: "p1", name: "mcp__claude-artifacts__publish_files", input: { files: [{ as: "project/A.dc.html", path: "/x/A.dc.html" }] } },
          ],
        },
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "p1", is_error: true, content: "Error: stale base_version" }] } },
    ]);
    expect(lines).toEqual([]);
  });

  test("a link that is not a claude.ai artifact is ignored", () => {
    const meta = (url: string) => ({ type: "system", subtype: "session_metadata", metadata: { artifacts: [{ url, title: "x" }] } });
    expect(run([meta("https://evil.example/artifact/abc"), meta("https://claude.ai/artifact/abc?x=<b>")])).toEqual([]);
  });

  test("a subagent's messages are not the session's design", () => {
    const m = {
      type: "system",
      subtype: "session_metadata",
      parent_tool_use_id: "agent1",
      metadata: { artifacts: [{ url: "https://claude.ai/artifact/abc", title: "x" }] },
    };
    expect(run([m])).toEqual([]);
  });

  test("the prompt names the folder yardd reads the frames from", () => {
    expect(designPrompt("/w/.crew/design/s1")).toContain("/w/.crew/design/s1/B-iphone.html");
  });

  test("availability is whether Claude Code lists an artifact skill", () => {
    expect(designAvailable([{ name: "review" }, { name: "artifact-capabilities" }])).toBe(true);
    expect(designAvailable([{ name: "review" }])).toBe(false);
    expect(designAvailable(undefined)).toBe(false);
  });
});
