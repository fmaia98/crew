import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Agent, ToolItem } from "./protocol";
import type { Row, WorkItem } from "./thread";
import { ActivityRow, LiveActivity, MateActivity, StepRow, SubagentRow, TurnFold, WorkGroup } from "./ToolActivity";

const sampleAgent: Agent = {
  id: "a1",
  name: "Reviewer",
  handle: "Reviewer",
  about: "Reviews PRs",
  instructions: "",
  memory: "",
  color: "violet",
  face: "bot",
  engine: "claude",
  model: "claude-sonnet-5-5",
  effort: "medium",
  permission: "ask",
  cwd: "",
  host: "local",
  setup: false,
  createdAt: 0,
  updatedAt: 0,
};

const cmdStep = (over: Partial<ToolItem> = {}): ToolItem => ({
  kind: "tool",
  key: "e1",
  itemId: "t1",
  toolKind: "command",
  title: "Ran",
  detail: "cargo test",
  state: "running",
  ...over,
});

describe("ToolActivity reusable components", () => {
  test("LiveActivity renders single-line Cloudflare ticker, step count, and actor mark without a redundant Working label", () => {
    const emptyHtml = renderToStaticMarkup(
      <LiveActivity entries={[]} since={null} actor={{ kind: "engine", engine: "claude" }} />,
    );
    expect(emptyHtml).not.toContain("Working");
    expect(emptyHtml).toContain("Thinking…");
    expect(emptyHtml).toContain("activity-actor-engine");

    const sessionHtml = renderToStaticMarkup(
      <LiveActivity entries={[cmdStep()]} since={null} actor={{ kind: "engine", engine: "claude" }} />,
    );
    expect(sessionHtml).not.toContain("Working");
    expect(sessionHtml).toContain("1 step");
    expect(sessionHtml).toContain("Running");
    expect(sessionHtml).toContain("cargo test");
    expect(sessionHtml).toContain("activity-actor-engine");
    expect(sessionHtml).toContain("--activity-accent:var(--brand-claude)");

    const mateHtml = renderToStaticMarkup(
      <LiveActivity
        entries={[cmdStep({ key: "e1", state: "ok" }), cmdStep({ key: "e2", toolKind: "read", title: "Read", detail: "src/app.tsx", state: "running" })]}
        since={null}
        actor={{ kind: "agent", agent: sampleAgent }}
      />,
    );
    expect(mateHtml).not.toContain("Working");
    expect(mateHtml).toContain("2 steps");
    expect(mateHtml).toContain("Reading");
    expect(mateHtml).toContain("src/app.tsx");
    expect(mateHtml).toContain("agent-avatar");
    expect(mateHtml).toContain("--activity-accent:var(--mate-bubble-fill, var(--ink))");

    const bgHtml = renderToStaticMarkup(
      <LiveActivity entries={[]} since={null} actor={{ kind: "engine", engine: "claude" }} sublabel="1 subagent still working…" />,
    );
    expect(bgHtml).toContain("1 subagent still working…");
    expect(bgHtml).not.toContain("activity-head-label");
  });

  test("MateActivity switches smoothly from live Cloudflare ticker to collapsed Activity drawer without mounting hidden tool rows", () => {
    const liveRow: Extract<Row, { type: "activity" }> = {
      type: "activity",
      key: "act-1",
      entries: [cmdStep()],
      failed: false,
      live: true,
      ms: null,
    };
    const liveHtml = renderToStaticMarkup(
      <MateActivity row={liveRow} render={() => null} working since={null} actor={{ kind: "agent", agent: sampleAgent }} />,
    );
    expect(liveHtml).toContain("activity-live");
    expect(liveHtml).not.toContain("Working");
    expect(liveHtml).toContain("Running");
    expect(liveHtml).toContain("1 step");

    const doneRow: Extract<Row, { type: "activity" }> = {
      type: "activity",
      key: "act-2",
      entries: [cmdStep({ state: "ok" }), cmdStep({ key: "e2", state: "failed" })],
      failed: true,
      live: false,
      ms: 7_000,
    };
    const doneHtml = renderToStaticMarkup(
      <MateActivity row={doneRow} render={() => null} working={false} actor={{ kind: "agent", agent: sampleAgent }} />,
    );
    expect(doneHtml).toContain("Activity");
    expect(doneHtml).toContain("2 steps");
    expect(doneHtml).toContain("7s");
    expect(doneHtml).toContain("Failed step");
    // Closed disclosure keeps .tool-row unmounted until expanded.
    expect(doneHtml).not.toContain("tool-row");
  });

  test("TurnFold renders duration, step count, summary, and keeps closed content unmounted", () => {
    const entries: WorkItem[] = [
      cmdStep({ key: "e1", state: "ok", output: "ok" }),
      cmdStep({ key: "e2", toolKind: "read", title: "Read", detail: "README.md", state: "ok" }),
    ];
    const row: Extract<Row, { type: "fold" }> = {
      type: "fold",
      key: "fold-1",
      rows: [{ type: "work", key: "w1", entries, live: false }],
      ms: 7_000,
      status: "completed",
      summary: "Ran 1 command, read 1 file",
      steps: 2,
    };
    const html = renderToStaticMarkup(<TurnFold row={row} render={() => null} actor={{ kind: "engine", engine: "claude" }} />);
    expect(html).toContain("Worked for 7s");
    expect(html).toContain("2 steps");
    expect(html).toContain("Ran 1 command, read 1 file");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("README.md");
  });

  test("TurnFold avoids repeating step count when summary already mentions steps", () => {
    const row: Extract<Row, { type: "fold" }> = {
      type: "fold",
      key: "fold-2",
      rows: [],
      ms: 2_000,
      status: "interrupted",
      summary: "1 step not run",
      steps: 1,
    };
    const html = renderToStaticMarkup(<TurnFold row={row} render={() => null} />);
    expect(html).toContain("Stopped after 2s");
    expect(html).toContain("1 step not run");
    expect(html).not.toContain("tsai-badge");
  });

  test("WorkGroup and StepRow handle live synthesis, failed state, board input, and subagent cards", () => {
    const entries: WorkItem[] = [cmdStep({ key: "e1", state: "ok" }), cmdStep({ key: "e2", state: "ok" })];
    const liveHtml = renderToStaticMarkup(<WorkGroup entries={entries} live working since={null} actor={{ kind: "engine", engine: "codex" }} />);
    expect(liveHtml).toContain("activity-live");
    expect(liveHtml).toContain("Putting it together…");

    const doneHtml = renderToStaticMarkup(<WorkGroup entries={entries} live={false} />);
    expect(doneHtml).toContain("Ran 2 commands");
    expect(doneHtml).toContain("2 steps");

    const stepHtml = renderToStaticMarkup(<StepRow entry={cmdStep({ state: "failed" })} />);
    expect(stepHtml).toContain("step-icon-failed");
    expect(stepHtml).toContain("failed");

    const boardHtml = renderToStaticMarkup(
      <StepRow entry={cmdStep({ toolKind: "board", title: "Drew", detail: "16 nodes", state: "ok", input: { nodes: [] } })} />,
    );
    expect(boardHtml).toContain("16 nodes");
    expect(boardHtml).not.toContain("disabled");

    const sub = cmdStep({
      toolKind: "other",
      title: "Agent",
      detail: "survey the repo",
      agent: "general-purpose",
      state: "ok",
      ms: 2_000,
      output: "done",
      steps: [cmdStep({ key: "c1", toolKind: "read", title: "Read", detail: "README.md", state: "ok" })],
    });
    const cardHtml = renderToStaticMarkup(<SubagentRow entry={sub} card />);
    expect(cardHtml).toContain("subagent-head");
    expect(cardHtml).toContain("subagent-title");
    expect(cardHtml).toContain("general-purpose");
    expect(cardHtml).toContain("1 step");

    const rowHtml = renderToStaticMarkup(<ActivityRow row={{ type: "stopped", key: "st1", ms: 4_000 }} render={() => null} />);
    expect(rowHtml).toContain("Stopped after 4s");
  });
});
