import { describe, expect, test } from "bun:test";
import { originLabel } from "@/entities/agent";
import { applyEvent } from "@/entities/session";
import { initial } from "@/entities/yard";
import type { AgentEvent, SlackMe, SlackOrigin, SlackView } from "@/shared/api";
import { reduce } from "./reducer";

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

const origin: SlackOrigin = { kind: "slack", team: "T1", channel: "C1", channelName: "#general", threadTs: "1.0", ts: "1.0", user: "U1", userName: "Gio" };

describe("the connection's status", () => {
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
    expect(originLabel({ ...origin, channelName: "#alerts", userName: "Datadog", watched: true, count: 3 })?.text).toBe(
      "Watched on Slack · #alerts · 3 messages",
    );
    expect(originLabel({ ...origin, channelName: "#alerts", userName: "Datadog", watched: true, count: 1 })?.text).toBe(
      "Watched on Slack · #alerts · from Datadog",
    );
    const [mine] = applyEvent([], { type: "user_message", text: "hi", origin: { kind: "user" } }, 0);
    expect(mine.kind === "user" && mine.origin).toBeUndefined();
  });
});
