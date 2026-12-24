import { describe, expect, test } from "bun:test";
import { accountsOn, initial, loginKey, type State } from "@/entities/yard";
import type { AccountEntry } from "@/shared/api";
import { reduce } from "./reducer";

const server = (state: State, msg: any) => reduce(state, { t: "server", msg });
const work: AccountEntry = { id: "a1", engine: "claude", name: "Work" };
const other: AccountEntry = { id: "a2", engine: "codex", name: "Company" };

describe("accounts in the store", () => {
  test("a snapshot and a host snapshot keep each host's accounts apart", () => {
    let s = server(initial, { op: "snapshot", sessions: [], models: {}, usage: {}, host: null, home: "/h", accounts: [work] });
    s = server(s, { op: "host.snapshot", hostId: "h1", sessions: [], models: {}, usage: {}, host: null, home: "/r", accounts: [other] });
    expect(accountsOn(s, "local")).toEqual([work]);
    expect(accountsOn(s, "h1")).toEqual([other]);
    expect(accountsOn(s, "h2")).toEqual([]);
  });

  test("an accounts message replaces one host's list", () => {
    let s = server(initial, { op: "accounts", accounts: [work] });
    s = server(s, { op: "accounts", hostId: "h1", accounts: [other] });
    s = server(s, { op: "accounts", accounts: [] });
    expect(accountsOn(s, "local")).toEqual([]);
    expect(accountsOn(s, "h1")).toEqual([other]);
  });

  test("engine status keeps its per-account states", () => {
    const s = server(initial, {
      op: "engines",
      engines: { claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: false } },
      accounts: { a1: { installed: true, loggedIn: false } },
    });
    expect(s.engines.local.claude.loggedIn).toBe(true);
    expect(s.engines.local.accounts?.a1.loggedIn).toBe(false);
  });

  test("a login for an account does not overwrite Default's", () => {
    let s = server(initial, { op: "login", engine: "claude", state: "url", url: "https://x/default" });
    s = server(s, { op: "login", engine: "claude", account: "a1", state: "url", url: "https://x/work" });
    expect(s.logins[loginKey("local", "claude")].url).toBe("https://x/default");
    expect(s.logins[loginKey("local", "claude", "a1")].url).toBe("https://x/work");
    expect(loginKey("local", "claude", "default")).toBe(loginKey("local", "claude"));
  });
});
