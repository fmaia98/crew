import { describe, expect, test } from "bun:test";
import type { AccountEntry, Models } from "@/shared/api";
import { accountChoices, accountLabel, accountName, accountOf, choiceOnEngine, usageForAccount, usageForPicks } from "./accounts";

const work: AccountEntry = { id: "a1", engine: "claude", name: "Work" };
const other: AccountEntry = { id: "a2", engine: "codex", name: "Company" };

describe("account helpers", () => {
  test("a session without an account runs on Default", () => {
    expect(accountOf(undefined)).toBe("default");
    expect(accountOf({})).toBe("default");
    expect(accountOf({ account: "a1" })).toBe("a1");
  });

  test("choices are Default first, then the engine's own accounts", () => {
    expect(accountChoices([work, other], "claude")).toEqual([
      { id: "default", name: "Default" },
      { id: "a1", name: "Work" },
    ]);
    expect(accountChoices([work, other], "codex").map((a) => a.name)).toEqual(["Default", "Company"]);
    expect(accountChoices(undefined, "claude")).toEqual([{ id: "default", name: "Default" }]);
  });

  test("names fall back to Default, then to the id of a removed account", () => {
    expect(accountName([work], "claude", "a1")).toBe("Work");
    expect(accountName([work], "claude", "default")).toBe("Default");
    expect(accountName([work], "claude", "gone")).toBe("gone");
  });

  test("a session names its account only where there is a choice", () => {
    expect(accountLabel([], { engine: "claude", account: "default" })).toBeNull();
    expect(accountLabel([work], { engine: "codex", account: "default" })).toBeNull();
    expect(accountLabel([work], { engine: "claude", account: "default" })).toBe("Default");
    expect(accountLabel([work], { engine: "claude", account: "a1" })).toBe("Work");
    expect(accountLabel([], { engine: "claude", account: "a1" })).toBe("a1");
  });

  test("usage is read per account", () => {
    const usage = {
      claude: { fiveHour: 0.47, sevenDay: 0.17 },
      accounts: { a1: { fiveHour: 0.91, sevenDay: 0.3 } },
    } as any;
    expect(usageForAccount(usage, "claude", "default").claude?.fiveHour).toBe(0.47);
    expect(usageForAccount(usage, "claude", "a1").claude?.fiveHour).toBe(0.91);
    expect(usageForAccount(usage, "claude", "a9").claude).toBeUndefined();
    const both = { ...usage, codex: { primary: { usedPercent: 12, windowDurationMins: 300 } } } as any;
    expect(usageForPicks(both, { claude: "a1" }).claude?.fiveHour).toBe(0.91);
    expect(usageForPicks(both, { claude: "a1" }).codex?.primary?.usedPercent).toBe(12);
    expect(usageForPicks(both, {}).claude?.fiveHour).toBe(0.47);
  });
});

describe("choiceOnEngine", () => {
  const models: Models = {
    claude: [{ id: "opus", name: "Opus", efforts: ["low", "high", "max"], defaultEffort: "high" }],
    codex: [
      { id: "fast", name: "Fast", efforts: ["low", "medium"], defaultEffort: "medium" },
      { id: "deep", name: "Deep", efforts: ["low", "medium", "xhigh"], defaultEffort: "medium", isDefault: true },
    ],
  };

  test("moves to the engine's default model and keeps an effort it has", () => {
    expect(choiceOnEngine(models, "codex", "low")).toEqual({ engine: "codex", model: "deep", effort: "low" });
  });

  test("falls back to the model's default effort", () => {
    expect(choiceOnEngine(models, "codex", "max")).toEqual({ engine: "codex", model: "deep", effort: "medium" });
  });

  test("takes the first model when none is marked default", () => {
    expect(choiceOnEngine({ ...models, codex: models.codex.slice(0, 1) }, "codex", "high")?.model).toBe("fast");
  });

  test("stays put when the engine has no models", () => {
    expect(choiceOnEngine({ ...models, codex: [] }, "codex", "high")).toBeNull();
  });
});
