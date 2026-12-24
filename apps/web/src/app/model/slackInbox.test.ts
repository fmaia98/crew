import { describe, expect, test } from "bun:test";
import { pageKey } from "@/entities/slack";
import { initial } from "@/entities/yard";
import type { SlackConversation, SlackMessage } from "@/shared/api";
import { reduce } from "./reducer";

const msg = (ts: string, extra: Partial<SlackMessage> = {}): SlackMessage => ({
  ts,
  user: "U1",
  text: `m${ts}`,
  edited: false,
  deleted: false,
  replyCount: 0,
  reactions: [],
  files: [],
  ...extra,
});
const conv = (id: string, extra: Partial<SlackConversation> = {}): SlackConversation => ({
  team: "T",
  id,
  kind: "im",
  name: id,
  peer: "",
  lastTs: "1",
  lastRead: "1",
  unread: 0,
  ...extra,
});

describe("the Slack inbox in the store", () => {
  test("comes with the snapshot and every change, from the hub only", () => {
    let s = reduce(initial, { t: "server", msg: { op: "snapshot", sessions: [], slackInbox: [conv("A")] } });
    expect(s.slackInbox.map((c) => c.id)).toEqual(["A"]);
    s = reduce(s, { t: "server", msg: { op: "slack.inbox", conversations: [conv("B"), conv("A")] } });
    expect(s.slackInbox.map((c) => c.id)).toEqual(["B", "A"]);
    expect(reduce(s, { t: "server", msg: { op: "slack.inbox", hostId: "h1", conversations: [] } }).slackInbox).toHaveLength(2);
    s = reduce(s, {
      t: "server",
      msg: { op: "slack.inbox.messages", team: "T", channel: "A", thread: null, before: null, messages: [msg("1")], users: {}, more: true },
    });
    s = reduce(s, { t: "server", msg: { op: "slack.inbox.message", team: "T", channel: "A", message: msg("2"), users: {} } });
    expect(s.slackPages["T/A"].messages.map((m) => m.ts)).toEqual(["1", "2"]);
  });
});

describe("his Slack from another device", () => {
  const view = (me: unknown, hosts: Record<string, unknown> = {}) => ({ me, hosts, allowed: [], agentApps: {} }) as never;
  const ready = { step: "ready", userId: "UME", teamId: "T", teamName: "W" };
  const server = (state: ReturnType<typeof reduce>, msg: object) => reduce(state, { t: "server", msg });

  test("a host's inbox shows when this yardd has none connected, and its own wins when it has", () => {
    let s = server(initial, { op: "hosts", hosts: [{ id: "h1", name: "box", status: "connected" }] });
    s = server(s, { op: "slack", slack: view(null, { h1: { me: ready } }) });
    s = server(s, { op: "host.snapshot", hostId: "h1", sessions: [], slackInbox: [conv("D1")], slackSync: null });
    expect(s.slackFrom).toBe("h1");
    expect(s.slackInbox.map((c) => c.id)).toEqual(["D1"]);
    s = server(s, { op: "slack.inbox", hostId: "h1", conversations: [conv("D1"), conv("D2")] });
    expect(s.slackInbox).toHaveLength(2);
    s = server(s, { op: "slack.inbox.messages", hostId: "h1", team: "T", channel: "D1", messages: [msg("1")], users: {}, more: false });
    expect(s.slackPages[pageKey("T", "D1")].messages).toHaveLength(1);
    s = server(s, { op: "slack.inbox.messages", team: "T", channel: "D2", messages: [msg("1")], users: {}, more: false });
    expect(s.slackPages[pageKey("T", "D2")]).toBeUndefined();
    s = server(s, { op: "slack", slack: view(ready, { h1: { me: ready } }) });
    expect(s.slackFrom).toBeNull();
    expect(s.slackInbox).toEqual([]);
    expect(s.slackPages).toEqual({});
    s = server(s, { op: "slack.inbox", conversations: [conv("D9")] });
    expect(s.slackInbox.map((c) => c.id)).toEqual(["D9"]);
  });

  test("a host with none connected changes nothing", () => {
    let s = server(initial, { op: "slack", slack: view(null, { h1: { me: null } }) });
    s = server(s, { op: "slack.inbox", hostId: "h1", conversations: [conv("D1")] });
    expect(s.slackFrom).toBeNull();
    expect(s.slackInbox).toEqual([]);
  });
});
