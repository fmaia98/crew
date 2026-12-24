import { describe, expect, test } from "bun:test";
import { relocated } from "@/entities/agent";
import { initial as empty } from "@/entities/yard";
import type { Agent } from "@/shared/api";
import { parseHash, routeHash } from "@/shared/config";
import { reduce } from "./reducer";

const agent = (id: string, name: string, extra: Partial<Agent> = {}): Agent => ({
  id,
  name,
  color: "blue",
  face: "",
  about: "",
  engine: "codex",
  model: "",
  effort: "",
  account: "default",
  cwd: "",
  permission: "ask",
  instructions: "",
  memory: "",
  chat: null,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const agents = [agent("g0", "Scribe"), agent("g1", "Reviewer"), agent("g2", "Release-bot")];

test("routes and the agents broadcast", () => {
  for (const route of [{ page: "agents" }, { page: "agent", id: "g1" }, { page: "agentEdit", id: "new" }] as const) {
    expect(parseHash(routeHash(route))).toEqual(route);
  }
  expect(parseHash("#/assistant")).toEqual({ page: "agents" });
  const s = reduce(empty, { t: "server", msg: { op: "agents", agents } });
  expect(s.agents.map((a) => a.id)).toEqual(["g0", "g1", "g2"]);
  expect(reduce(s, { t: "server", msg: { op: "agents", hostId: "box", agents: [] } }).agents.length).toBe(3);
});

describe("agents that live on their host", () => {
  const far = agent("h1~g7", "Far", { host: "h1", chat: "h1~s3" });
  test("an agent's page follows it to its host, and back", () => {
    expect(relocated([far], "h1~g7")).toBe("h1~g7");
    expect(relocated([far], "g7")).toBe("h1~g7");
    expect(relocated([agent("g7", "Far")], "h1~g7")).toBe("g7");
    expect(relocated([far, agent("h2~g7", "Far", { host: "h2" })], "g7")).toBeNull();
    expect(relocated([far], "g8")).toBeNull();
    let s = reduce(empty, { t: "server", msg: { op: "agents", agents: [agent("g7", "Far")] } });
    s = reduce(s, { t: "route", route: { page: "agent", id: "g7" } });
    s = reduce(s, { t: "server", msg: { op: "agents", agents: [far] } });
    expect(s.route).toEqual({ page: "agent", id: "h1~g7" });
    expect(reduce(s, { t: "route", route: { page: "agentEdit", id: "g7" } }).route).toEqual({ page: "agentEdit", id: "h1~g7" });
  });
});
