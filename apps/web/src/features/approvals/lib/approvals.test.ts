import { describe, expect, test } from "bun:test";
import type { SessionMeta } from "@/shared/api";
import { approvalCount, approvalItem, askedFor, pendingApprovals, waitedFor } from "./approvals";

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id,
    title: id,
    engine: "codex",
    model: "m",
    effort: "low",
    cwd: "/w",
    status: "idle",
    host: "local",
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }) as SessionMeta;

const agents = [{ id: "oncall", name: "On-call", chat: "chat-1" }];

describe("Approvals", () => {
  test("lists every waiting request, mates' Slack ones first, then the longest waiting", () => {
    const sessions = {
      plain: meta("plain", {
        status: "needs_approval",
        waiting: [
          {
            requestId: "q",
            kind: "question",
            title: "Which port?",
            questions: [{ question: "Which port?", header: "", multiSelect: false, options: [] }],
            at: 100,
          },
        ],
      }),
      alert: meta("alert", {
        status: "needs_approval",
        agent: "oncall",
        slackPlace: "T0/C0ALERTS/1.2",
        title: "#eng-alerts · thread · Triggered",
        waiting: [{ requestId: "c", kind: "command", title: "aws configure list-profiles", at: 500 }],
      }),
      quiet: meta("quiet"),
      chat: meta("chat-1", { status: "needs_approval", agent: "oncall", waiting: [{ requestId: "e", kind: "edit", title: "notes.md", at: 50 }] }),
    };
    const rows = pendingApprovals(sessions, agents);
    expect(rows.map((r) => r.key)).toEqual(["alert:c", "chat-1:e", "plain:q"]);
    expect(rows[0].agent?.name).toBe("On-call");
    expect(rows[0].fromSlack).toBe(true);
    expect(rows[1].fromSlack).toBe(false);
    expect(approvalCount(sessions, agents)).toBe(3);
  });

  test("a session an older host reports as waiting, without its requests, still shows", () => {
    const rows = pendingApprovals({ old: meta("old", { status: "needs_approval", updatedAt: 7 }) }, []);
    expect(rows).toHaveLength(1);
    expect(rows[0].request).toEqual({ requestId: "", at: 7 });
    expect(askedFor(rows[0].request)).toBe("Waiting for you");
  });

  test("nothing waits: an empty list", () => {
    expect(pendingApprovals({ a: meta("a", { status: "running" }) }, agents)).toEqual([]);
  });

  test("the card is the thread's own approval card", () => {
    expect(approvalItem({ requestId: "c", kind: "command", title: "ls", detail: "why", at: 1 }, false)).toEqual({
      kind: "approval",
      key: "c",
      requestId: "c",
      approvalKind: "command",
      title: "ls",
      detail: "why",
      decision: null,
    });
    const q = approvalItem({ requestId: "q", kind: "question", questions: [{ question: "A?", header: "", multiSelect: false, options: [] }], at: 1 }, true);
    expect(q.questions?.[0].question).toBe("A?");
    expect(q.sending).toBe(true);
  });

  test("how long it waited and what it asks read in words", () => {
    expect(waitedFor(1_000, 1_000 + 20_000)).toBe("just now");
    expect(waitedFor(0, 12 * 60_000)).toBe("12 min");
    expect(waitedFor(0, 90 * 60_000)).toBe("1 h 30 min");
    expect(waitedFor(0, 10 * 3_600_000)).toBe("10 h");
    expect(waitedFor(0, 72 * 3_600_000)).toBe("3 d");
    expect(askedFor({ requestId: "s", kind: "slackAccess", at: 0 })).toBe("Someone in Slack asks it to use its tools");
    expect(askedFor({ requestId: "c", kind: "command", at: 0 })).toBe("Run a command");
  });
});
