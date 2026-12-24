import { expect, test } from "bun:test";
import { fiveHourResumeAt, fromResetStatus, fromUsageReport, mergeUsage } from "./usage";

test("one rate_limit_event carries one window; later events add to it", () => {
  let u = mergeUsage(null, { status: "allowed", rateLimitType: "five_hour", utilization: 0.47, resetsAt: 1_800_010_000 });
  expect(u).toEqual({ status: "allowed", windows: { five_hour: { utilization: 0.47, resetsAt: 1_800_010_000 } } });
  u = mergeUsage(u, { status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.17, resetsAt: 1_800_300_000 });
  expect(u.status).toBe("allowed_warning");
  expect(Object.keys(u.windows).sort()).toEqual(["five_hour", "seven_day"]);
  expect(u.windows.five_hour.utilization).toBe(0.47);
});

test("a newer event for the same window replaces it", () => {
  const first = mergeUsage(null, { rateLimitType: "five_hour", utilization: 0.4, resetsAt: 100 });
  const next = mergeUsage(first, { rateLimitType: "five_hour", utilization: 0.5, resetsAt: 200 });
  expect(next.windows.five_hour).toEqual({ utilization: 0.5, resetsAt: 200 });
});

test("the per-model weekly windows are kept under their own names", () => {
  const u = mergeUsage(null, { rateLimitType: "seven_day_sonnet", utilization: 0.08, resetsAt: 5 });
  expect(u.windows.seven_day_sonnet).toEqual({ utilization: 0.08, resetsAt: 5 });
});

test("unifiedWindows, when the CLI sends them, fill every window at once; reset times may be ISO strings", () => {
  const u = mergeUsage(null, {
    status: "allowed",
    unifiedWindows: {
      five_hour: { utilization: 0.3, resets_at: "2027-01-15T08:00:00Z" },
      seven_day: { utilization: 0.1, resetsAt: 1_800_300_000 },
      seven_day_opus: { utilization: null, resets_at: null },
    },
  });
  expect(u.windows.five_hour).toEqual({ utilization: 0.3, resetsAt: Date.parse("2027-01-15T08:00:00Z") / 1000 });
  expect(u.windows.seven_day).toEqual({ utilization: 0.1, resetsAt: 1_800_300_000 });
  expect(u.windows.seven_day_opus).toBeUndefined();
});

test("an event with no utilization updates the status and keeps what was known", () => {
  const known = mergeUsage(null, { rateLimitType: "five_hour", utilization: 0.6, resetsAt: 9 });
  const next = mergeUsage(known, { status: "rejected", rateLimitType: "five_hour" });
  expect(next.status).toBe("rejected");
  expect(next.windows.five_hour).toEqual({ utilization: 0.6, resetsAt: 9 });
});

test("an empty or odd event does not throw", () => {
  expect(mergeUsage(null, undefined)).toEqual({ windows: {} });
  expect(mergeUsage(null, { rateLimitType: 5, utilization: "x" })).toEqual({ windows: {} });
});

test("the usage report's limits become the same windows as rate_limit_event", () => {
  const report = {
    rate_limits: {
      limits: [
        { kind: "session", percent: 92, resets_at: "2026-11-17T17:00:01.002829+00:00" },
        { kind: "weekly_all", percent: 64, resets_at: "2026-11-20T04:00:01+00:00" },
        { kind: "weekly_scoped", percent: 7, resets_at: "2026-11-20T04:00:00+00:00", scope: { model: { id: null, display_name: "Opus 5.5" } } },
        { kind: "something_new", percent: 50 },
        { kind: "session", percent: "x" },
      ],
    },
  };
  expect(fromUsageReport(report)).toEqual({
    windows: {
      five_hour: { utilization: 0.92, resetsAt: Date.parse("2026-11-17T17:00:01.002829+00:00") / 1000 },
      seven_day: { utilization: 0.64, resetsAt: Date.parse("2026-11-20T04:00:01+00:00") / 1000 },
      seven_day_opus: { utilization: 0.07, resetsAt: Date.parse("2026-11-20T04:00:00+00:00") / 1000 },
      something_new: { utilization: 0.5, resetsAt: null, label: "Something new" },
    },
  });
  expect(fromUsageReport({ rate_limits: { limits: [] } })).toBeNull();
  expect(fromUsageReport({})).toBeNull();
});

test("report rows beyond session and the weeks are kept, labelled, so a new limit shows without a release", () => {
  const report = {
    rate_limits: {
      limits: [
        { kind: "session", group: "session", percent: 11, resets_at: "2026-11-26T20:19:59+00:00", scope: null },
        {
          kind: "weekly_scoped",
          group: "weekly",
          percent: 30,
          resets_at: "2026-11-27T04:00:00+00:00",
          scope: { model: null, surface: { display_name: "Claude Design" } },
        },
        { kind: "monthly_all", group: "monthly", percent: 5, resets_at: "2026-12-01T00:00:00+00:00", scope: null },
      ],
    },
  };
  expect(fromUsageReport(report)).toEqual({
    windows: {
      five_hour: { utilization: 0.11, resetsAt: Date.parse("2026-11-26T20:19:59+00:00") / 1000 },
      seven_day_claude_design: { utilization: 0.3, resetsAt: Date.parse("2026-11-27T04:00:00+00:00") / 1000, label: "Week · Claude Design" },
      monthly_all: { utilization: 0.05, resetsAt: Date.parse("2026-12-01T00:00:00+00:00") / 1000, label: "Monthly" },
    },
  });
});

const status = {
  eligible: true,
  grants: [
    {
      id: "full-reset-2611",
      label: "One full limit reset (November 2026)",
      resets_total: 1,
      resets_left: 0,
      ends_at: "2026-12-10T22:00:00+00:00",
      clears: ["five_hour", "seven_day", "seven_day_overage_included"],
      paused: false,
      usable_now: false,
      gives_back_weekly: false,
    },
    {
      id: "free_reset_oct_2026",
      label: "Free limit reset",
      resets_total: 1,
      resets_left: 1,
      ends_at: "2026-12-16T04:59:00+00:00",
      clears: ["five_hour", "seven_day", "seven_day_overage_included"],
      paused: false,
      usable_now: true,
      gives_back_weekly: false,
    },
    {
      id: "launch-2610-fable",
      label: "New model launch: one Fable reset for Max, Team Premium and Enterprise Premium",
      resets_total: 1,
      resets_left: 1,
      ends_at: "2027-03-09T07:59:00+00:00",
      clears: ["five_hour", "seven_day_overage_included"],
      paused: false,
      usable_now: true,
      gives_back_weekly: true,
    },
    {
      id: "launch-2610-fable-6mo",
      label: "New model launch: one more Fable reset at 6 months' tenure",
      resets_total: 1,
      resets_left: 1,
      ends_at: "2027-03-09T07:59:00+00:00",
      clears: ["five_hour", "seven_day_overage_included"],
      paused: true,
      usable_now: true,
      gives_back_weekly: true,
    },
  ],
};

test("reset grants are named by what they refill, spent and paused ones count as none left", () => {
  const r = fromResetStatus(status)!;
  expect(r.map((g) => [g.id, g.name, g.left, g.total])).toEqual([
    ["full-reset-2611", "Full reset", 0, 1],
    ["free_reset_oct_2026", "Full reset", 1, 1],
    ["launch-2610-fable", "Fable reset", 1, 1],
    ["launch-2610-fable-6mo", "Fable reset", 0, 1],
  ]);
  expect(r[1].endsAt).toBe(Date.parse("2026-12-16T04:59:00+00:00") / 1000);
  expect(r[2].clears).toEqual(["five_hour", "seven_day_overage_included"]);
  expect(r[2].givesBackWeekly).toBe(true);
});

test("no reset list for an account the server does not offer resets to", () => {
  expect(fromResetStatus({ eligible: false, ineligible_reason: "surface", grants: [] })).toBeNull();
  expect(fromResetStatus(null)).toBeNull();
  expect(fromResetStatus({ eligible: true, grants: [{ label: "no id" }] })).toEqual([]);
});

test("only an explicitly rejected five-hour window supplies an automatic resume time", () => {
  expect(fiveHourResumeAt({ status: "rejected", rateLimitType: "five_hour", resetsAt: 1_800_010_000 })).toBe(1_800_010_000_000);
  expect(fiveHourResumeAt({ status: "rejected", rateLimitType: "seven_day", resetsAt: 1_800_010_000 })).toBeNull();
  expect(fiveHourResumeAt({ status: "allowed_warning", rateLimitType: "five_hour", resetsAt: 1_800_010_000 })).toBeNull();
  expect(fiveHourResumeAt({ status: "rejected", rateLimitType: "five_hour" })).toBeNull();
});
