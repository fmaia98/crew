import { describe, expect, test } from "bun:test";
import type { AgentEvent, SlackAgentApp, SlackMe, SlackOrigin, SlackView } from "./protocol";
import { applyEvent } from "./protocol";
import { allowedSummary, avatarIconSvg, matchingMembers, hostSlack, iconKey, mySteps, sendsIcon, setupSteps, slackStatus, tokensNeeded } from "./slack";
import { originLabel } from "./agents";
import { avatarSvg } from "./faces";
import { initial, reduce } from "./store";

const view = (extra: Partial<SlackView> = {}): SlackView => ({ me: null, allowed: [], ...extra });
const me = (extra: Partial<SlackMe> = {}): SlackMe => ({
  step: "ready", appId: "A1", teamId: "T1", teamName: "Acme", userName: "Gio", canRedirect: true, userToken: "xoxp-…abcd", appToken: "xapp-…wxyz", ...extra,
});

const origin: SlackOrigin = { kind: "slack", team: "T1", channel: "C1", channelName: "#general", threadTs: "1.0", ts: "1.0", user: "U1", userName: "Gio" };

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
    expect(allowedSummary(view({ allowed: [{ id: "U1", name: "Gio" }, { id: "U2", name: "Ana" }] }))).toBe("2 people.");
  });

  test("comes with the snapshot and every change, from the hub only", () => {
    let s = reduce(initial, { t: "server", msg: { op: "snapshot", sessions: [], slack: view({ me: me({ state: "connecting" }) }) } });
    expect(s.slack?.me?.state).toBe("connecting");
    s = reduce(s, { t: "server", msg: { op: "slack", slack: view({ me: me({ state: "connected" }) }) } });
    expect(s.slack?.me?.state).toBe("connected");
    expect(reduce(s, { t: "server", msg: { op: "slack", hostId: "h1", slack: view() } }).slack?.me?.state).toBe("connected");
  });
});

describe("a message from Slack in the thread", () => {
  test("keeps its origin and reads as channel and person", () => {
    const ev: AgentEvent = { type: "user_message", text: "look at #12", origin };
    const [item] = applyEvent([], ev, 0);
    expect(item.kind === "user" && item.origin).toEqual(origin);
    expect(originLabel(origin)).toEqual({ text: "From Gio on Slack · #general", agentId: null });
    expect(originLabel({ ...origin, channelName: "Direct message" })?.text).toBe("From Gio on Slack · Direct message");
    expect(originLabel({ ...origin, channelName: "Direct message", sharedDm: true })?.text).toBe("Via Slack");
    expect(originLabel({ ...origin, channelName: "", userName: "" })?.text).toBe("From U1 on Slack · C1");
    expect(originLabel({ kind: "slack" })?.text).toBe("From someone on Slack");
    // A watched channel's notice: where it came from and how many.
    expect(originLabel({ ...origin, channelName: "#alerts", userName: "Datadog", watched: true, count: 3 })?.text).toBe("Watched on Slack · #alerts · 3 messages");
    expect(originLabel({ ...origin, channelName: "#alerts", userName: "Datadog", watched: true, count: 1 })?.text).toBe("Watched on Slack · #alerts · from Datadog");
    const [mine] = applyEvent([], { type: "user_message", text: "hi", origin: { kind: "user" } }, 0);
    expect(mine.kind === "user" && mine.origin).toBeUndefined();
  });
});

describe("an agent's own Slack app", () => {
  const app = (extra: Partial<SlackAgentApp> = {}): SlackAgentApp => ({ step: "install", appId: "A1", teamId: "T1", teamName: "Acme", handle: "reviewer", ownerName: "", canRedirect: true, ...extra });

  test("takes only the configuration token with a public address and an https page", () => {
    expect(tokensNeeded(view({ publicUrl: "https://slack.example.com", canRedirect: true }))).toBe(1);
    expect(tokensNeeded(view({ publicUrl: "", canRedirect: true }))).toBe(2);
    expect(tokensNeeded(view({ canRedirect: false }))).toBe(3);
    // An older yardd says neither.
    expect(tokensNeeded(view())).toBe(3);
  });

  test("numbers only the steps it still takes", () => {
    expect(setupSteps(view({ publicUrl: "https://slack.example.com" }), undefined)).toEqual(["Token", "Approve"]);
    expect(setupSteps(view(), undefined)).toEqual(["Token", "Approve", "Connect"]);
    // A made app keeps the way it was made, whatever the address is now.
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
    // A colour that is not one cannot break out of its attribute: no icon.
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

  test("has one key per picture, whichever window drew it", () => {
    // A page names a face's gradients after where React mounted it (useId),
    // and a phone-sized window mounts it elsewhere than a desktop one.
    const paint = { background: "crimson", light: "white", clear: "transparent" };
    const drawn = (uid: string, color: "rose" | "teal" = "rose") => avatarIconSvg(avatarSvg({ color, face: "glasses" }, 88, uid), paint) ?? "";
    expect(avatarSvg({ color: "rose", face: "glasses" }, 88, "f_r_2_")).toContain('id="f_r_2_-skin"');
    expect(iconKey(drawn("f_r_2_"))).toBe(iconKey(drawn("f_r_3_")));
    // As the page inlines computed style: references quoted inside url().
    const styled = (uid: string) => avatarIconSvg(`<svg><defs><radialGradient id="${uid}-skin"/><clipPath id="${uid}-skin-2"/></defs><circle fill="url(&quot;#${uid}-skin&quot;)" clip-path="url(&quot;#${uid}-skin-2&quot;)"/></svg>`, paint) ?? "";
    expect(iconKey(styled("f_r_2_"))).toBe(iconKey(styled("f_r_7_")));
    // Each reference still names its own gradient.
    const ids = [...styled("f_r_2_").matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(styled("f_r_2_")).toContain(`#${id}`);
    // Another colour is another picture.
    expect(iconKey(drawn("f_r_2_", "teal"))).not.toBe(iconKey(drawn("f_r_2_")));
  });

  test("waits for an offline host instead of being refused on every page view", () => {
    expect(sendsIcon("v1-new", "v1-old", "", true)).toBe(true);
    expect(sendsIcon("v1-new", "v1-new", "", true)).toBe(false);
    // Tried once in this window: a refusal is shown in its dialog, not retried.
    expect(sendsIcon("v1-new", "v1-old", "v1-new", true)).toBe(false);
    // Its host is offline: not sent, and not counted as tried, so it goes once the host is back.
    expect(sendsIcon("v1-new", "v1-old", "", false)).toBe(false);
  });
});

describe("an agent's own app on its host", () => {
  test("is made with that host's workspaces and addresses", () => {
    const view = { configured: false, workspaces: [{ teamId: "T1", teamName: "Mac's" }], canRedirect: true, publicUrl: "", hosts: { h1: { workspaces: [{ teamId: "T2", teamName: "Server's" }], canRedirect: false, publicUrl: "" } } } as unknown as SlackView;
    expect(hostSlack(view, "local")?.workspaces?.[0].teamId).toBe("T1");
    expect(hostSlack(view, "h1")?.workspaces?.[0].teamId).toBe("T2");
    expect(tokensNeeded(hostSlack(view, "h1"))).toBe(3);
    // A host that has said nothing yet offers no workspace.
    expect(hostSlack(view, "h2")?.workspaces).toEqual([]);
    expect(hostSlack(null, "h1")).toBeNull();
  });
});
