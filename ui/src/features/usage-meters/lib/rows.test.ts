import { describe, expect, test } from "bun:test";
import { chipMeter, type SubscriptionSource, subscriptionRows } from "./rows";

const NOW = 1_800_000_000_000;
const at = (ms: number) => Math.floor(ms / 1000);
const claude = (five: number) => ({
  windows: {
    five_hour: { utilization: five, resetsAt: at(NOW + 3_600_000) },
    seven_day: { utilization: 0.17, resetsAt: at(NOW + 3 * 86_400_000) },
  },
});
const source = (loggedIn: boolean | null, usage = claude(0.47)): SubscriptionSource => ({
  host: "local",
  usage: { claude: usage },
  accounts: [],
  engines: {
    claude: { installed: true, loggedIn },
    codex: { installed: true, loggedIn },
  },
});

const chip = (rows: ReturnType<typeof subscriptionRows>, account: string | null = null) =>
  chipMeter(rows.find((r) => r.engine === "claude" && r.account === account)!);

describe("chipMeter", () => {
  test("shows the fullest meter of a signed-in account", () => {
    expect(chip(subscriptionRows([source(true)], NOW))?.percent).toBe(47);
  });

  test("leaves out an account that needs sign-in, as its card does", () => {
    expect(chip(subscriptionRows([source(false)], NOW))).toBeUndefined();
  });

  test("a login state not read yet still shows the last report", () => {
    expect(chip(subscriptionRows([source(null)], NOW))?.percent).toBe(47);
  });

  test("an added account's chip reads its own report, not Default's", () => {
    const work: SubscriptionSource = {
      host: "local",
      usage: { claude: claude(0.2), accounts: { acct_work: claude(0.91) } },
      accounts: [{ id: "acct_work", engine: "claude", name: "TEST-Work" }],
      engines: { claude: { installed: true, loggedIn: true }, accounts: { acct_work: { installed: true, loggedIn: true } } },
    };
    const rows = subscriptionRows([work], NOW);
    expect(chip(rows)?.percent).toBe(20);
    expect(chip(rows, "TEST-Work")?.percent).toBe(91);
  });
});
