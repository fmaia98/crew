import { expect, test } from "bun:test";
import { agentToolsProfile, isOwnTool, ownToolLabel } from "./agentTools";
import { describe as describeTool } from "./tools";

const server = { type: "stdio", command: "/bin/yardd", args: ["agent-tools"], env: { YARD_TOOLS_KEY: "k" } };

test("an agent's conversation gets the server, allowed unasked", () => {
  expect(agentToolsProfile({ tools: server })).toEqual({ mcpServers: { crew: server }, allowedTools: ["mcp__crew"] });
});

test("other sessions and restricted ones get nothing", () => {
  expect(agentToolsProfile({})).toEqual({});
  expect(agentToolsProfile({ tools: null })).toEqual({});
  expect(agentToolsProfile({ restricted: true, tools: server })).toEqual({});
});

test("calls read as what they did", () => {
  expect(isOwnTool("mcp__crew__remember")).toBe(true);
  expect(isOwnTool("mcp__other__remember")).toBe(false);
  expect(ownToolLabel("mcp__crew__message_agent", { to: "@Reviewer", text: "look at\n#12" })).toEqual({ title: "Messaged @Reviewer", detail: "look at #12" });
  expect(describeTool("mcp__crew__notify_owner", { message: "Need a key" }, "/")).toEqual({ kind: "other", title: "Asked for you", detail: "Need a key" });
  expect(describeTool("mcp__chart__show_chart", {}, "/").title).toBe("show_chart");
  expect(ownToolLabel("mcp__crew__update_setup", { name: "Deployer", about: "Watches deploys" })).toEqual({
    title: "Updated its setup",
    detail: "name, about",
  });
  expect(ownToolLabel("mcp__crew__slack_reply", { text: "Deployed\nto prod" })).toEqual({ title: "Posted in Slack", detail: "Deployed to prod" });
});
