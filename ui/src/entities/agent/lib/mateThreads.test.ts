import { expect, test } from "bun:test";
import type { SlackPlace } from "@/shared/api";
import { mateThreads, placeKind, placeLabel, placeRoute, threadPreview, threadTitle } from "./mateThreads";

const place = (key: string, agentId: string, at: number, name = "#eng-alerts"): SlackPlace => ({ key, agentId, sessionId: `s-${key}`, name, at });

test("a mate's threads are its places, newest first", () => {
  const places = [place("T1/C1/1.1", "oncall", 5), place("T1/C1/2.2", "reviewer", 9), place("T1/C1/3.3", "oncall", 7)];
  expect(mateThreads(places, "oncall").map((p) => p.key)).toEqual(["T1/C1/3.3", "T1/C1/1.1"]);
  expect(mateThreads(places, "nobody")).toEqual([]);
  expect(mateThreads(undefined, "oncall")).toEqual([]);
});

test("a place opens its Slack thread, and reads as one", () => {
  expect(placeRoute(place("T1/C1/1.1", "oncall", 1))).toEqual({ page: "session", id: "s-T1/C1/1.1" });
  expect(placeRoute(place("T1/C1", "oncall", 1))).toEqual({ page: "session", id: "s-T1/C1" });
  expect(placeRoute(place("", "oncall", 1))).toBeNull();
  expect(placeLabel(place("T1/C1/1.1", "oncall", 1, "#general · thread · TEST"))).toBe("#general · thread · TEST");
  expect(placeKind(place("T1/C1/1.1", "oncall", 1, "#general · thread · TEST"))).toBeNull();
  expect(placeKind(place("T1/C1/1.1", "oncall", 1, "#general"))).toBe("thread");
  expect(placeKind(place("T1/C1", "oncall", 1, "#general"))).toBeNull();
});

test("show the topic before a long channel name and keep the full label available", () => {
  const label = "#eng-notifications-customer-domains · thread · *DNS failure* · retry";
  const message = place("T1/C1/1.1", "oncall", 1, label);
  expect(threadTitle(message)).toEqual({ subject: "DNS failure · retry", channel: "#eng-notifications-customer-domains" });
  expect(placeLabel(message)).toBe(label);
  expect(threadTitle(place("T1/D1/", "oncall", 2, "DM with Ana"))).toEqual({ subject: "DM with Ana", channel: null });
  expect(threadTitle(place("T1/C1/2.2", "oncall", 3))).toEqual({ subject: "#eng-alerts", channel: null });
});

test("a short preview keeps the current thread without growing as more arrive", () => {
  const threads = [5, 4, 3, 2, 1].map((n) => place(`T1/C1/${n}`, "oncall", n));
  expect(threadPreview(threads)).toEqual(threads.slice(0, 3));
  expect(threadPreview(threads, threads[4].sessionId)).toEqual([threads[0], threads[1], threads[4]]);
  expect(threadPreview(threads, threads[0].sessionId)).toEqual(threads.slice(0, 3));
  expect(threadPreview(threads, "unrelated")).toEqual(threads.slice(0, 3));
  expect(threadPreview(threads.slice(0, 1))).toEqual([threads[0]]);
});
