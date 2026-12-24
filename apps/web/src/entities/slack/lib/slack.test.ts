import { describe, expect, test } from "bun:test";
import type { SlackAgentApp, SlackMe, SlackView } from "@/shared/api";
import { allowedSummary, avatarIconSvg, hostSlack, iconKey, matchingMembers, mySteps, sendsIcon, setupSteps, slackStatus, tokensNeeded } from "./slack";

const view = (extra: Partial<SlackView> = {}): SlackView => ({ me: null, allowed: [], ...extra });
const me = (extra: Partial<SlackMe> = {}): SlackMe => ({
  step: "ready",
  appId: "A1",
  teamId: "T1",
  teamName: "Acme",
  userName: "Gio",
  canRedirect: true,
  userToken: "xoxp-…abcd",
  appToken: "xapp-…wxyz",
  ...extra,
});

test("Slack access search keeps namesakes distinct and matches accents, handles and IDs", () => {
  const people = [
    { id: "UONE", name: "Sam", realName: "Sam García", handle: "reviewer" },
    { id: "UTWO", name: "Sam", realName: "Sam Reed", handle: "reader" },
  ];
  expect(matchingMembers(people, "sAm")).toEqual(people);
  expect(matchingMembers(people, " garcia  sam ")).toEqual([people[0]]);
  expect(matchingMembers(people, "@Read")).toEqual([people[1]]);
  expect(matchingMembers(people, "uone")).toEqual([people[0]]);
  expect(matchingMembers(people, " ")).toEqual([]);
  expect(matchingMembers(people, "none")).toEqual([]);
});

describe("the connection's status", () => {
  test("is the owner's own Slack: its step, then who he is and where, or the error", () => {
    expect(slackStatus(view())).toEqual({ label: "Not connected", tone: "muted", line: "Your direct messages and the channels you choose" });
    expect(slackStatus(view({ me: me({ step: "install" }) })).label).toBe("Approve in Slack");
    expect(slackStatus(view({ me: me({ step: "appToken" }) })).line).toBe("Approved by Gio in Acme. Paste its connection token.");
    expect(slackStatus(view({ me: me({ state: "connected", handle: "gio" }) }))).toEqual({ label: "Connected", tone: "ok", line: "As @gio in Acme" });
    expect(slackStatus(view({ me: me({ state: "error", error: "Your user token was refused (auth.test: invalid_auth)." }) })).line).toContain("invalid_auth");
    expect(slackStatus(view({ me: me({ state: "connecting" }) })).label).toBe("Connecting…");
  });

  test("numbers his steps", () => {
    expect(mySteps(view()).at).toBe(0);
    expect(mySteps(view({ me: me({ step: "install" }) })).at).toBe(1);
    expect(mySteps(view({ me: me({ step: "appToken" }) })).at).toBe(2);
    expect(mySteps(view({ me: me() })).at).toBe(3);
  });

  test("says whose requests can use tools", () => {
    expect(allowedSummary(view())).toContain("approves an agent's app");
    expect(allowedSummary(view({ allowed: [{ id: "U1", name: "Gio" }] }))).toBe("Only Gio.");
    expect(
      allowedSummary(
        view({
          allowed: [
            { id: "U1", name: "Gio" },
            { id: "U2", name: "Ana" },
          ],
        }),
      ),
    ).toBe("2 people.");
  });
});

describe("an agent's own Slack app", () => {
  const app = (extra: Partial<SlackAgentApp> = {}): SlackAgentApp => ({
    step: "install",
    appId: "A1",
    teamId: "T1",
    teamName: "Acme",
    handle: "reviewer",
    ownerName: "",
    canRedirect: true,
    ...extra,
  });

  test("takes only the configuration token with a public address and an https page", () => {
    expect(tokensNeeded(view({ publicUrl: "https://slack.example.com", canRedirect: true }))).toBe(1);
    expect(tokensNeeded(view({ publicUrl: "", canRedirect: true }))).toBe(2);
    expect(tokensNeeded(view({ canRedirect: false }))).toBe(3);
    expect(tokensNeeded(view())).toBe(3);
  });

  test("numbers only the steps it still takes", () => {
    expect(setupSteps(view({ publicUrl: "https://slack.example.com" }), undefined)).toEqual(["Token", "Approve"]);
    expect(setupSteps(view(), undefined)).toEqual(["Token", "Approve", "Connect"]);
    expect(setupSteps(view(), app({ eventsUrl: "https://slack.example.com/slack/events" }))).toEqual(["Token", "Approve"]);
    expect(setupSteps(view({ publicUrl: "https://slack.example.com" }), app({ eventsUrl: "" }))).toEqual(["Token", "Approve", "Connect"]);
  });

  test("wears the agent's face, drawn from the page's avatar, on its colour", () => {
    const face = '<svg viewBox="0 0 24 24" x="0" y="0" width="24" height="24" stroke="white"><path d="M8 10h.01"/></svg>';
    const svg = avatarIconSvg(face, { background: "teal", light: "white", clear: "transparent" }) ?? "";
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 24 24">')).toBe(true);
    expect(svg).toContain('<rect width="24" height="24" fill="teal"/>');
    expect(svg).toContain('<stop offset="0" stop-color="white"/><stop offset="0.7" stop-color="transparent"/>');
    expect(svg).toContain(face);
    expect(avatarIconSvg(face, { background: '"/><script>', light: "", clear: "" })).toBeNull();
    expect(avatarIconSvg(face, { background: "teal", light: '"><x', clear: "" })).toContain('stop-color="transparent"');
  });

  test("is sent again only when its picture changed", () => {
    const a = avatarIconSvg("<svg/>", { background: "teal", light: "", clear: "" }) ?? "";
    const b = avatarIconSvg("<svg/>", { background: "navy", light: "", clear: "" }) ?? "";
    expect(iconKey(a)).toBe(iconKey(a));
    expect(iconKey(a)).not.toBe(iconKey(b));
    expect(iconKey(a)).toMatch(/^v1-[0-9a-f]{16}$/);
  });

  test("waits for an offline host instead of being refused on every page view", () => {
    expect(sendsIcon("v1-new", "v1-old", "", true)).toBe(true);
    expect(sendsIcon("v1-new", "v1-new", "", true)).toBe(false);
    expect(sendsIcon("v1-new", "v1-old", "v1-new", true)).toBe(false);
    expect(sendsIcon("v1-new", "v1-old", "", false)).toBe(false);
  });
});

describe("an agent's own app on its host", () => {
  test("is made with that host's workspaces and addresses", () => {
    const view = {
      configured: false,
      workspaces: [{ teamId: "T1", teamName: "Mac's" }],
      canRedirect: true,
      publicUrl: "",
      hosts: { h1: { workspaces: [{ teamId: "T2", teamName: "Server's" }], canRedirect: false, publicUrl: "" } },
    } as unknown as SlackView;
    expect(hostSlack(view, "local")?.workspaces?.[0].teamId).toBe("T1");
    expect(hostSlack(view, "h1")?.workspaces?.[0].teamId).toBe("T2");
    expect(tokensNeeded(hostSlack(view, "h1"))).toBe(3);
    expect(hostSlack(view, "h2")?.workspaces).toEqual([]);
    expect(hostSlack(null, "h1")).toBeNull();
  });
});
