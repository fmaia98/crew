import { expect, test } from "bun:test";
import { agentToolsProfile } from "./agentTools";

const tools = { type: "stdio", command: "yardd" };
const browser = { type: "stdio", command: "playwright-mcp" };

test("the browser is added next to Crew's tools, but never runs unasked", () => {
  expect(agentToolsProfile({ tools, browser })).toEqual({ mcpServers: { crew: tools, "crew-browser": browser }, allowedTools: ["mcp__crew"] });
  expect(agentToolsProfile({ browser })).toEqual({ mcpServers: { "crew-browser": browser } });
  expect(agentToolsProfile({ restricted: true, tools, browser })).toEqual({});
});
