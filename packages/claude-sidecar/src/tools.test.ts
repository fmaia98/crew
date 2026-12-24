import { expect, test } from "bun:test";
import { describe as describeTool, toolStarted } from "./tools";

test("calls that leave work in the process after the turn are flagged for yardd", () => {
  const started = (name: string, input: unknown) => toolStarted({ id: "t", name, input }, "/w");
  expect(started("Bash", { command: "gh pr checks --watch", run_in_background: true }).keepsAlive).toBe("background");
  expect(started("Monitor", { command: "tail -f log" }).keepsAlive).toBe("monitor");
  expect(started("ScheduleWakeup", { delaySeconds: 600 }).keepsAlive).toBe("wakeup");
  expect(started("CronCreate", { cron: "*/5 * * * *" }).keepsAlive).toBe("cron");
  expect(started("CronDelete", { id: "c1" }).endsCron).toBe(true);
  expect(started("Bash", { command: "ls" }).keepsAlive).toBeUndefined();
  expect(started("Agent", { prompt: "x", run_in_background: true }).keepsAlive).toBeUndefined();
});

test("an MCP tool shows its own name, with its server in the detail", () => {
  const shown = (name: string) => {
    const { title, detail } = describeTool(name, {}, "/");
    return [title, detail.split(" · ")[0]];
  };
  expect(shown("mcp__chart__show_chart")).toEqual(["show_chart", "chart"]);
  expect(shown("mcp__my_server__do__it")).toEqual(["do__it", "my_server"]);
  expect(shown("mcp____a__b")).toEqual(["b", "__a"]);
  expect(shown("mcp__chart__")[0]).toBe("mcp__chart__");
  expect(shown("mcp__chart")[0]).toBe("mcp__chart");
});
