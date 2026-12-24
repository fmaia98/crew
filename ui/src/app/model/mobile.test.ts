import { expect, test } from "bun:test";
import { initial } from "@/entities/yard";
import { reduce } from "./reducer";

test("setup state follows the hub, survives snapshots and ignores remote phones", () => {
  const connected = reduce(initial, { t: "server", msg: { op: "mobile.status", mobile: { configured: true } } });
  expect(connected.mobile.configured).toBe(true);
  expect(reduce(connected, { t: "server", msg: { op: "mobile.status", hostId: "remote", mobile: { configured: false } } }).mobile.configured).toBe(true);
  expect(reduce(initial, { t: "server", msg: { op: "snapshot", sessions: [], mobile: { configured: true } } }).mobile.configured).toBe(true);
  expect(reduce(connected, { t: "server", msg: { op: "snapshot", sessions: [] } }).mobile.configured).toBe(false);
});
