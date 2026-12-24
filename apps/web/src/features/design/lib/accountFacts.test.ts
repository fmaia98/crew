import { expect, test } from "bun:test";
import { accountFacts, continueOn, limitTitle, planName } from "./accountFacts";

test("a plan reads as its name", () => {
  expect(planName("max")).toBe("Claude Max");
  expect(planName("team")).toBe("Claude Team");
  expect(planName("pro")).toBe("Claude Pro");
  expect(planName("enterprise")).toBe("Claude Enterprise");
  expect(planName(undefined)).toBeNull();
  expect(planName("")).toBeNull();
});

test("an account row has its plan, login, what is left of each window, and a warning when low", () => {
  const now = Date.UTC(2026, 11, 6, 12);
  const usage = {
    claude: { windows: { five_hour: { utilization: 0.06, resetsAt: now / 1000 + 3600 }, seven_day: { utilization: 0.3, resetsAt: now / 1000 + 86400 } } },
    accounts: { w: { windows: { five_hour: { utilization: 0.82, resetsAt: now / 1000 + 5400 }, seven_day: { utilization: 0.19, resetsAt: null } } } },
  };
  const engines = {
    claude: { installed: true, loggedIn: true, account: "me@example.com", plan: "max" },
    accounts: { w: { installed: true, loggedIn: true, account: "work@example.com", plan: "team" } },
  };
  const d = accountFacts("default", engines, usage, now);
  expect(d).toMatchObject({ plan: "Claude Max", login: "me@example.com", loggedOut: false, low: null });
  expect(d.meters.map((m) => [m.label, m.left])).toEqual([
    ["5h", 94],
    ["Week", 70],
  ]);
  const w = accountFacts("w", engines, usage, now);
  expect(w.plan).toBe("Claude Team");
  expect(w.meters.map((m) => [m.label, m.left, m.level])).toEqual(
    [
      ["5h", 18],
      ["Week", 81],
    ].map(([l, n]) => [l, n, l === "5h" ? "warn" : "ok"]),
  );
  expect(w.low).toMatch(/^Low on 5-hour usage, resets /);
});

test("a logged-out account says so; one never read says nothing", () => {
  const out = accountFacts("o", { accounts: { o: { installed: true, loggedIn: false } } }, {}, 0);
  expect(out).toMatchObject({ loggedOut: true, plan: null, login: null, meters: [] });
  expect(accountFacts("x", undefined, {}, 0)).toMatchObject({ loggedOut: false, plan: null, meters: [] });
});

test("out of usage names the window and when it resets", () => {
  const at = new Date(2026, 11, 6, 19, 40).getTime();
  expect(limitTitle("Personal", { window: "five_hour", resetsAt: at / 1000 })).toMatch(/^Personal hit its 5-hour limit \(resets 7:40/);
  expect(limitTitle("Work", { window: "seven_day", resetsAt: null })).toBe("Work hit its weekly limit");
  expect(limitTitle("Work", { window: "other", resetsAt: null })).toBe("Work hit its usage limit");
});

test("it offers to continue on the account with the most left that can design", () => {
  const rows = [
    { account: "default", name: "Personal", available: true, used: 1 },
    { account: "w", name: "Work", available: true, used: 0.3 },
    { account: "t", name: "Team 2", available: true, used: 0.1 },
    { account: "o", name: "Old", available: false, used: 0 },
  ];
  expect(continueOn(rows, "default")?.account).toBe("t");
  expect(continueOn(rows, "t")?.account).toBe("w");
  expect(continueOn(rows.slice(0, 1), "default")).toBeNull();
});
