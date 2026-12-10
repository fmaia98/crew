// Every limit window an engine reports, with when it resets, for every engine
// and account: the owner asked to see "the resets the harnesses give us, like
// the full reset, weekly reset, etc" without digging for them.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as U from "./usage";
import * as M from "./UsageMeters";
import type { SubscriptionSource } from "./UsageMeters";

// Read through the modules so each test fails on its own claim, not on a
// missing export, before the change.
const { metersFor, noLimitsNote, reportsLimits } = U;
const fullResets = (...a: Parameters<typeof U.fullResets>) => U.fullResets(...a);
const { Subscriptions, UsageBar, subscriptionRows, chipMeter } = M;
const resetGroups = (...a: Parameters<typeof U.resetGroups>) => U.resetGroups(...a);

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (ms: number) => Math.floor(ms / 1000);

const claude = (now: number) => ({
  windows: {
    five_hour: { utilization: 0.91, resetsAt: at(now + HOUR + 35 * MIN + 30_000) },
    seven_day: { utilization: 0.51, resetsAt: at(now + 2 * DAY + 3 * HOUR + 30_000) },
    seven_day_fable: { utilization: 0.04, resetsAt: at(now + 2 * DAY + 3 * HOUR + 30_000) },
  },
});

const codex = (now: number) => ({
  limitId: "codex",
  primary: { usedPercent: 52, windowDurationMins: 10080, resetsAt: at(now + 4 * DAY + 30_000) },
  secondary: null,
  byLimitId: {
    codex: { limitId: "codex", primary: { usedPercent: 52, windowDurationMins: 10080, resetsAt: at(now + 4 * DAY) } },
    codex_spark: { limitId: "codex_spark", limitName: "GPT-Spark", primary: { usedPercent: 7, windowDurationMins: 300, resetsAt: at(now + 2 * HOUR) } },
  },
  resetCredits: {
    availableCount: 3,
    credits: [
      { id: "a", resetType: "codexRateLimits", status: "available", expiresAt: at(now + 13 * DAY), title: "Full reset" },
      { id: "b", resetType: "codexRateLimits", status: "available", expiresAt: at(now + 24 * DAY), title: "Full reset" },
      { id: "c", resetType: "codexRateLimits", status: "available", expiresAt: at(now + 30 * DAY), title: "Full reset" },
      { id: "d", resetType: "codexRateLimits", status: "used", expiresAt: at(now + 30 * DAY), title: "Full reset" },
    ],
  },
});

const source = (now: number): SubscriptionSource => ({
  host: "local",
  usage: { claude: claude(now), codex: codex(now) } as any,
  accounts: [],
  engines: { claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true }, opencode: { installed: true } } as any,
});

// The resets a Max account held on 2026-11-27, as the sidecar reads them:
// a spent monthly full reset, a free one, two Fable resets.
const claudeResets = (now: number) => [
  { id: "full-reset-2611", name: "Full reset", label: "One full limit reset", left: 0, total: 1, endsAt: at(now + 13 * DAY), clears: ["five_hour", "seven_day"], usableNow: false, givesBackWeekly: false },
  { id: "free_reset_oct_2026", name: "Full reset", label: "Free limit reset", left: 1, total: 1, endsAt: at(now + 19 * DAY), clears: ["five_hour", "seven_day"], usableNow: true, givesBackWeekly: false },
  { id: "launch-2610-fable-6mo", name: "Fable reset", label: "One more Fable reset", left: 1, total: 1, endsAt: at(now + 102 * DAY + HOUR), clears: ["five_hour", "seven_day_overage_included"], usableNow: true, givesBackWeekly: true },
  { id: "launch-2610-fable", name: "Fable reset", label: "One Fable reset", left: 1, total: 1, endsAt: at(now + 102 * DAY), clears: ["five_hour", "seven_day_overage_included"], usableNow: true, givesBackWeekly: true },
];

const bar = (sources: SubscriptionSource[]) =>
  renderToStaticMarkup(<UsageBar sources={sources} onManageAccounts={() => {}} onManage={() => {}} onRefresh={async () => ({})} onReset={async () => ({})} />);

describe("the usage bar", () => {
  test("one chip per account, each with its fullest window and the resets it holds", () => {
    const now = Date.now();
    const html = bar([{ ...source(now), usage: { claude: { ...claude(now), resets: claudeResets(now) }, codex: codex(now) } as any }]);
    expect(html).toContain('aria-label="Claude · Default usage"');
    expect(html).toContain('aria-label="Codex · Default usage"');
    expect(html).toContain("91%");
    expect(html).toContain("52%");
    // Claude holds 3 (the spent one is not counted), Codex 3.
    expect(html.match(/aria-label="3 resets"/g)?.length).toBe(2);
    // Only the reset that expires first anywhere (Codex's, in 13 days) is flagged.
    expect(html.match(/usage-dot/g)?.length).toBe(1);
  });

  test("an account that needs sign-in shows no stale percent", () => {
    const now = Date.now();
    const html = bar([{ ...source(now), engines: { claude: { installed: true, loggedIn: false }, codex: { installed: true, loggedIn: true } } as any }]);
    expect(html).toContain("Sign in");
    expect(html).not.toContain("91%");
  });

  test("nothing to show, no bar", () => {
    expect(bar([])).toBe("");
  });
});

describe("Claude's limit resets", () => {
  test("grouped by kind, full resets first, the one expiring first is the one spent", () => {
    const now = Date.now();
    const { groups, spent } = resetGroups("claude", { claude: { ...claude(now), resets: claudeResets(now) } } as any, now);
    expect(groups.map((g) => [g.name, g.count, g.id])).toEqual([
      ["Full reset", 1, "free_reset_oct_2026"],
      ["Fable reset", 2, "launch-2610-fable"],
    ]);
    expect(groups[1].clears).toEqual(["five_hour", "seven_day_overage_included"]);
    expect(spent).toBe(1);
  });

  test("an expired grant is not offered", () => {
    const now = Date.now();
    const old = claudeResets(now).map((g) => ({ ...g, endsAt: at(now - HOUR) }));
    expect(resetGroups("claude", { claude: { windows: {}, resets: old } } as any, now).groups).toEqual([]);
  });

  test("Codex's credits are one kind, spending the one that expires first", () => {
    const now = Date.now();
    const { groups } = resetGroups("codex", { codex: codex(now) } as any, now);
    expect(groups).toEqual([{ key: "codex", name: "Full reset", count: 3, id: "a", expiresAt: at(now + 13 * DAY) * 1000, clears: ["primary", "secondary"] }]);
  });

  test("Subscriptions lists every kind an account holds", () => {
    const now = Date.now();
    const html = renderToStaticMarkup(<Subscriptions sources={[{ ...source(now), usage: { claude: { ...claude(now), resets: claudeResets(now) } } as any }]} onManage={() => {}} />);
    expect(html).toContain("1 full reset · 2 Fable resets available");
  });
});

describe("reset times at a glance", () => {
  test("Subscriptions gives each reset as a time and as a countdown", () => {
    const html = renderToStaticMarkup(<Subscriptions sources={[source(Date.now())]} onManage={() => {}} />);
    expect(html).toMatch(/Resets [^<]*\d:\d\d[^<]* · in 1 h 35 min/);
    expect(html).toContain("in 2 d 3 h");
  });
});

describe("Codex full resets and per-model limits", () => {
  test("available full-reset credits are counted, with the soonest expiry", () => {
    const now = Date.now();
    const r = fullResets("codex", { codex: codex(now) } as any, now);
    expect(r?.count).toBe(3);
    expect(r?.title).toBe("Full reset");
    expect(r?.expiresAt).toBe(at(now + 13 * DAY) * 1000);
  });

  test("Subscriptions shows them on the Codex account", () => {
    const html = renderToStaticMarkup(<Subscriptions sources={[source(Date.now())]} onManage={() => {}} />);
    expect(html).toContain("3 full resets available");
  });

  // Codex 0.171's schema: `credits` is null when only `availableCount` is known,
  // and the backend may cap the list below it. The count is availableCount.
  const withCredits = (now: number, resetCredits: unknown) => ({ codex: { ...codex(now), resetCredits } }) as any;

  test("only the count known (no credit rows): the count, with no expiry", () => {
    const now = Date.now();
    const r = fullResets("codex", withCredits(now, { availableCount: 2, credits: null }), now);
    expect(r).toEqual({ count: 2, title: "Full reset", expiresAt: null });
    const html = renderToStaticMarkup(<Subscriptions sources={[{ ...source(now), usage: withCredits(now, { availableCount: 2, credits: null }) }]} onManage={() => {}} />);
    expect(html).toContain("2 full resets available");
    expect(html).not.toContain("xpires");
  });

  test("a capped list: the count is availableCount, the expiry the soonest listed", () => {
    const now = Date.now();
    const listed = [{ id: "a", resetType: "codexRateLimits", status: "available", expiresAt: at(now + 6 * DAY), title: "Full reset" }];
    const r = fullResets("codex", withCredits(now, { availableCount: 5, credits: listed }), now);
    expect(r).toEqual({ count: 5, title: "Full reset", expiresAt: at(now + 6 * DAY) * 1000 });
  });

  test("a listed credit that expired since the read is not counted", () => {
    const now = Date.now();
    const listed = [
      { id: "a", resetType: "codexRateLimits", status: "available", expiresAt: at(now - DAY), title: "Full reset" },
      { id: "b", resetType: "codexRateLimits", status: "available", expiresAt: at(now + 3 * DAY), title: "Full reset" },
    ];
    expect(fullResets("codex", withCredits(now, { availableCount: 4, credits: listed }), now)?.count).toBe(3);
  });

  test("none available, or an answer without the count", () => {
    const now = Date.now();
    expect(fullResets("codex", withCredits(now, { availableCount: 0, credits: [] }), now)).toBeNull();
    expect(fullResets("codex", withCredits(now, { availableCount: 0, credits: null }), now)).toBeNull();
    const listed = [{ id: "a", resetType: "codexRateLimits", status: "available", expiresAt: null, title: "Full reset" }];
    expect(fullResets("codex", withCredits(now, { credits: listed }), now)?.count).toBe(1);
  });

  test("a second Codex limit (another model's) is a meter of its own, the main one is not repeated", () => {
    const now = Date.now();
    const meters = metersFor("codex", { codex: codex(now) } as any, now);
    expect(meters.map((m) => m.label)).toEqual(["Week", "5-hour · GPT-Spark"]);
  });
});

describe("Claude windows beyond the known three", () => {
  test("a labelled window from the usage report is shown under its label", () => {
    const now = Date.now();
    const usage = { claude: { windows: { ...claude(now).windows, weekly_design: { utilization: 0.2, resetsAt: at(now + DAY), label: "Week · Design" } } } };
    expect(metersFor("claude", usage as any, now).map((m) => m.label)).toContain("Week · Design");
  });

  test("an unlabelled window that is not a limit stays out", () => {
    const now = Date.now();
    const usage = { claude: { windows: { five_hour: { utilization: 0.1, resetsAt: null }, overage: { utilization: 0.3, resetsAt: null } } } };
    expect(metersFor("claude", usage as any, now).map((m) => m.key)).toEqual(["five_hour"]);
  });
});

describe("Grok and the engines without limits", () => {
  test("Grok's credit allowance reads as a meter with its reset", () => {
    const now = Date.now();
    expect(reportsLimits("grok")).toBe(true);
    const meters = metersFor("grok", { grok: { windows: { week: { utilization: 0.3, resetsAt: at(now + 3 * DAY), label: "Week" } } } } as any, now);
    expect(meters).toHaveLength(1);
    expect(meters[0].percent).toBe(30);
    expect(meters[0].resetsAt).toBe(at(now + 3 * DAY) * 1000);
  });

  test("OpenCode gets a bottom bar chip and shows all reported Go windows", () => {
    const now = Date.now();
    const base = source(now);
    const bare = subscriptionRows([base], now).find((r) => r.engine === "opencode");
    expect(bare?.name).toBe("OpenCode · Default");
    expect(bare?.meters).toEqual([]);
    const withGo = {
      ...base, usage: { ...base.usage, opencode: { windows: {
        five_hour: { utilization: 0.93, resetsAt: at(now + HOUR) },
        seven_day: { utilization: 0.42, resetsAt: at(now + DAY) },
        month: { utilization: 0.25, resetsAt: at(now + 15 * DAY), label: "Month" },
      } } },
    };
    const go = subscriptionRows([withGo], now).find((r) => r.engine === "opencode")!;
    expect(go.meters.map((m) => [m.label, m.percent])).toEqual([["5-hour", 93], ["Week", 42], ["Month", 25]]);
    expect(chipMeter(go)?.resetsAt).toBe(at(now + HOUR) * 1000);
    expect(noLimitsNote()).toBe("Gemini and Antigravity don't report subscription limits.");
  });
});
