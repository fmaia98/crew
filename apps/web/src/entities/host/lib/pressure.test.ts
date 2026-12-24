import { describe, expect, test } from "bun:test";
import type { Host, PressureEpisode } from "@/shared/api";
import { episodeLength, episodePeaks, mergePages, stallNote } from "./pressure";

const GB = 1024 ** 3;
const episode = (over: Partial<PressureEpisode> = {}): PressureEpisode => ({
  id: "1",
  start: 0,
  end: null,
  lastSeen: 0,
  reasons: ["load"],
  peak: { load: 140, cores: 28, memUsed: 22.1 * GB, memTotal: 23.4 * GB, swapUsed: 3 * GB, swapTotal: 3 * GB },
  top: {
    at: 0,
    load: 140,
    memUsed: 22 * GB,
    swapUsed: 3 * GB,
    sessions: [
      { id: "s1", title: "TEST-hog", engine: "claude", cpuCores: 8, memBytes: 9 * GB },
      { id: "s2", title: "TEST-small", engine: "codex", automation: "Nightly", cpuCores: 0.5, memBytes: 12 * GB },
    ],
    procs: [{ pid: 4242, name: "yardd", cmd: "/tmp/target/debug/yardd", cpuCores: 3, memBytes: 2 * GB }],
  },
  ...over,
});
const host = (over: Partial<Host> = {}): Host => ({
  id: "local",
  name: "box",
  cpu: 99,
  cores: 28,
  load: 139.6,
  memUsed: 22 * GB,
  memTotal: 23.4 * GB,
  diskUsed: 0,
  diskTotal: 1,
  cpuHistory: [],
  episode: episode(),
  ...over,
});

describe("the stalled note", () => {
  test("for a session yardd lists as quiet while the host is overloaded", () => {
    const h = host({ stalled: [{ id: "s1", quietSecs: 312 }] });
    expect(stallNote(h, "s1")).toBe("No progress for 5 min: the host is overloaded (load 140).");
    expect(stallNote(h, "s2")).toBeNull();
    expect(stallNote(host({ stalled: [{ id: "s1", quietSecs: 42 }], episode: episode({ reasons: ["memory"] }), memUsed: 22.4 * GB }), "s1")).toBe(
      "No progress for 42 s: the host is overloaded (1.0 GB free).",
    );
    expect(stallNote(host({ stalled: [] }), "s1")).toBeNull();
    expect(stallNote(undefined, "s1")).toBeNull();
  });
});

describe("the history", () => {
  test("how long an episode lasted, or has lasted so far", () => {
    expect(episodeLength(episode({ start: 0, end: 45_000 }), 0)).toBe("45 s");
    expect(episodeLength(episode({ start: 0, end: 12 * 60_000 + 10_000 }), 0)).toBe("12 min");
    expect(episodeLength(episode({ start: 0, end: 65 * 60_000 }), 0)).toBe("1 h 5 min");
    expect(episodeLength(episode({ start: 0, end: null }), 3 * 60_000)).toBe("3 min so far");
  });
  test("its peaks", () => {
    expect(episodePeaks(episode())).toBe("Load 140 on 28 cores · memory 22.1 of 23.4 GB · swap 3.0 of 3.0 GB");
    expect(episodePeaks(episode({ peak: { ...episode().peak, swapTotal: 0, swapUsed: 0 } }))).toBe("Load 140 on 28 cores · memory 22.1 of 23.4 GB");
  });
  test("older pages join the recent ones without repeats, newest first", () => {
    const e = (id: string, start: number) => episode({ id, start, end: start + 1 });
    expect(mergePages([e("c", 3), e("b", 2)], [e("b", 2), e("a", 1)]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});
