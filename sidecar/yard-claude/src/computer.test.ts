import { expect, test } from "bun:test";
import { agentToolsProfile } from "./agentTools";

const tools = { type: "stdio", command: "yardd" };
const computer = { "crew-computer": { type: "stdio", command: "yardd" }, "crew-browser": { type: "stdio", command: "playwright-mcp" } };

test("the computer is added next to Crew's tools, but never runs unasked", () => {
  expect(agentToolsProfile({ tools, computer })).toEqual({ mcpServers: { crew: tools, ...computer }, allowedTools: ["mcp__crew"] });
  expect(agentToolsProfile({ tools, computer: {} })).toEqual({ mcpServers: { crew: tools }, allowedTools: ["mcp__crew"] });
  expect(agentToolsProfile({ restricted: true, tools, computer })).toEqual({});
});
