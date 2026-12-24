import { describe, expect, test } from "bun:test";
import { initial } from "@/entities/yard";
import type { Automation } from "@/shared/api";
import { reduce } from "./reducer";

const auto = (id: string): Automation => ({
  id,
  name: id,
  prompt: "p",
  cwd: "/w",
  engine: "codex",
  model: "m",
  effort: "low",
  permission: "ask",
  base: "",
  schedule: { kind: "daily", time: "09:00" },
  skipWhileRunning: true,
  maxFiveHour: null,
  maxWeek: null,
  enabled: true,
  createdAt: 1,
  nextRun: 5,
});

describe("automations in the store", () => {
  test("each host keeps its own list", () => {
    let s = reduce(initial, { t: "server", msg: { op: "snapshot", sessions: [], automations: [auto("a")] } });
    expect(s.automations.local.map((a) => a.id)).toEqual(["a"]);
    s = reduce(s, { t: "server", msg: { op: "automations", hostId: "h", automations: [auto("b")] } });
    expect(s.automations.h.map((a) => a.id)).toEqual(["b"]);
    expect(s.automations.local.map((a) => a.id)).toEqual(["a"]);
    s = reduce(s, { t: "server", msg: { op: "automations", automations: [] } });
    expect(s.automations.local).toEqual([]);
    expect(s.automations.h).toHaveLength(1);
  });
  test("a host snapshot carries the host's list, and an old host has none", () => {
    let s = reduce(initial, { t: "server", msg: { op: "host.snapshot", hostId: "h", sessions: [], automations: [auto("b")] } });
    expect(s.automations.h).toHaveLength(1);
    s = reduce(s, { t: "server", msg: { op: "host.snapshot", hostId: "h", sessions: [] } });
    expect(s.automations.h).toEqual([]);
  });
});
