// Antigravity's limits in the usage bar: agy reports them itself (`agy usage
// --json`, read by yardd without a turn), per model group, a 5-hour and a
// weekly bucket each. The owner saw no Antigravity chip after 0.35.0.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as U from "./usage";
import * as M from "./UsageMeters";
import * as A from "./automations";
import type { SubscriptionSource } from "./UsageMeters";
import type { EngineStates } from "./protocol";

// Read through the modules so each test fails on its own claim before the change.
const { metersFor, noLimitsNote, reportsLimits } = U;
const { UsageBar, subscriptionRows, chipMeter } = M;

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => Math.floor(ms / 1000);

/** What yardd keeps from `agy usage --json` (usage::antigravity_from_usage). */
const agy = (gemini5h: number, resets = at(NOW + 3 * HOUR)) => ({
  windows: {
    "gemini-weekly": { utilization: 0.12, resetsAt: at(NOW + 6 * DAY), label: "Week · Gemini", order: 0 },
    "gemini-5h": { utilization: gemini5h, resetsAt: resets, label: "5-hour · Gemini", order: 1 },
    "3p-weekly": { utilization: 0, resetsAt: null, label: "Week · Claude and GPT", order: 2 },
    "3p-5h": { utilization: 0.3, resetsAt: at(NOW + HOUR), label: "5-hour · Claude and GPT", order: 3 },
  },
});
const engines: EngineStates = {
  claude: { installed: true, loggedIn: true },
  antigravity: { installed: true, loggedIn: true, plan: "Google AI Ultra" },
  gemini: { installed: true, loggedIn: true },
};
const source = (extra: Partial<SubscriptionSource> = {}): SubscriptionSource => ({
  host: "local",
  usage: { antigravity: agy(0.91) } as any,
  accounts: [],
  engines,
  ...extra,
});
const row = (rows: ReturnType<typeof subscriptionRows>, engine: string, account: string | null = null) =>
  rows.find((r) => r.engine === engine && r.account === account);
const bar = (sources: SubscriptionSource[]) =>
  renderToStaticMarkup(<UsageBar sources={sources} onManageAccounts={() => {}} onManage={() => {}} onRefresh={async () => ({})} onReset={async () => ({})} />);

describe("Antigravity's limits", () => {
  test("Antigravity reports limits, Gemini still none", () => {
    expect(reportsLimits("antigravity")).toBe(true);
    expect(reportsLimits("gemini")).toBe(false);
    expect(noLimitsNote()).toBe("Gemini doesn't report subscription limits.");
  });

  test("every bucket is a meter, each group's 5-hour before its week", () => {
    const meters = metersFor("antigravity", { antigravity: agy(0.91) } as any, NOW);
    expect(meters.map((m) => [m.label, Math.round(m.percent)])).toEqual([
      ["5-hour · Gemini", 91],
      ["Week · Gemini", 12],
      ["5-hour · Claude and GPT", 30],
      ["Week · Claude and GPT", 0],
    ]);
    expect(meters[0].resetsAt).toBe(at(NOW + 3 * HOUR) * 1000);
    expect(meters[3].resetsAt).toBeNull();
  });

  test("a logged-in Antigravity has a chip with its fullest window", () => {
    const agyRow = row(subscriptionRows([source()], NOW), "antigravity")!;
    expect(agyRow.name).toBe("Antigravity · Default");
    expect(agyRow.meters).toHaveLength(4);
    expect(chipMeter(agyRow)?.percent).toBe(91);
    const html = bar([source()]);
    expect(html).toContain('aria-label="Antigravity · Default usage"');
    expect(html).toContain("91%");
  });

  test("the newest report wins across hosts, as for the other engines", () => {
    const rows = subscriptionRows([
      source({ usage: { antigravity: agy(0.2) } as any }),
      source({ host: "box", usage: { antigravity: agy(0.6, at(NOW + 4 * HOUR)) } as any }),
    ], NOW);
    const agyRows = rows.filter((r) => r.engine === "antigravity");
    expect(agyRows).toHaveLength(1);
    expect(agyRows[0].host).toBe("box");
    expect(chipMeter(agyRows[0])?.percent).toBe(60);
  });

  test("signed out: Sign in, not the last report", () => {
    const rows = subscriptionRows([source({ engines: { ...engines, antigravity: { installed: true, loggedIn: false } } })], NOW);
    expect(chipMeter(row(rows, "antigravity")!)).toBeUndefined();
    expect(row(rows, "antigravity")?.identity).toBe("Needs sign-in");
  });

  test("an added account has no source for its limits, so no chip of its own", () => {
    // `agy usage` takes no profile flags: it reads only the default sign-in.
    const rows = subscriptionRows([source({ accounts: [{ id: "acct_agy", engine: "antigravity", name: "TEST-Work" }] })], NOW);
    expect(rows.filter((r) => r.engine === "antigravity").map((r) => r.name)).toEqual(["Antigravity · Default"]);
  });

  test("Gemini still has no chip", () => {
    expect(row(subscriptionRows([source()], NOW), "gemini")).toBeUndefined();
  });

  test("scheduled runs do not use Antigravity's figures (yardd's automations read none)", () => {
    expect(A.usageCaps("antigravity", true)).toMatchObject({
      fiveHour: false, week: false, note: "Antigravity usage is shown in the bottom bar. Scheduled runs do not use it.",
    });
  });
});
