import { describe, expect, test } from "bun:test";
import type { SessionMeta } from "./protocol";
import { historyShortcut, navigationEntries, navigationShortcut, selectedIndex } from "./navigation";

const session = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta => ({
  id, title: id, engine: "codex", model: "m", effort: "low", cwd: "/work/app", status: "idle", host: "local", createdAt: 0, updatedAt: 0, ...patch,
});
const context = { localName: "This Mac", hosts: [{ id: "remote", name: "Dev box" }] };

describe("navigationEntries", () => {
  test("recent sessions come first, followed by every page and Import", () => {
    const entries = navigationEntries([session("old"), session("new", { updatedAt: 5 })], context, "");
    expect(entries.slice(0, 2).map((e) => e.title)).toEqual(["new", "old"]);
    expect(entries.filter((e) => e.group === "Pages").map((e) => e.title)).toEqual(["New session", "Mates", "Approvals", "Automations", "Connectors", "Settings", "Hosts", "Subscriptions", "Sessions", "Archived sessions", "Import"]);
  });
  test("attention and answers precede recent sessions, including an archived approval and an agent answer", () => {
    const agentContext = { ...context, agents: [{ id: "g1", name: "Reviewer", about: "", chat: "chat" }] };
    const entries = navigationEntries([
      session("recent", { updatedAt: 50 }),
      session("approval", { status: "needs_approval", archived: true }),
      session("answer", { updatedAt: 10 }),
      session("chat", { agent: "g1" }),
    ], agentContext, "", (s) => s.id === "approval" ? "Needs attention" : ["answer", "chat"].includes(s.id) ? "Answered" : undefined);
    expect(entries.slice(0, 4).map(({ title, group }) => [title, group])).toEqual([
      ["approval", "Needs attention"], ["answer", "Answered"], ["Reviewer", "Answered"], ["recent", "Sessions"],
    ]);
  });
  test("search includes archived sessions and runs, matching every word across metadata", () => {
    const s = session("investigation", { host: "remote", archived: true, automation: "a", branch: "fix/login", group: "Backend" });
    expect(navigationEntries([s], context, "DEV login backend")[0]?.route).toEqual({ page: "session", id: "investigation" });
    expect(navigationEntries([s], context, "login absent")).toEqual([]);
    expect(navigationEntries([s], context, "archived").find(e => e.group === "Sessions")?.title).toBe("investigation");
  });
  test("status marks survive filtering and unread Slack conversations open their own page", () => {
    const c = { team: "T1", id: "G1", kind: "mpim" as const, name: "Demo group", peer: "", lastTs: "2", lastRead: "1", unread: 1, preview: "group handoff" };
    const withSlack = { ...context, slackInbox: [c] };
    const working = session("handoff", { status: "running" });
    const rows = navigationEntries([working], withSlack, "handoff", undefined, () => "working");
    expect(rows.find((e) => e.title === "handoff")?.mark).toBe("working");
    expect(rows.find((e) => e.title === c.name)).toMatchObject({ mark: "unread", route: { page: "slack", team: "T1", channel: "G1" } });
    expect(navigationEntries([], withSlack, "").some((entry) => entry.group === "Slack")).toBe(false);
  });
  test("a session's detail names its repository and branch, not the worktree path under the data dir", () => {
    const s = session("fix login", { cwd: "/home/me/.yard/wt/app/yard-fix-login-1a2b", repo: "/work/app", branch: "yard/fix-login-1a2b" });
    const [row] = navigationEntries([s], context, "");
    expect(row.detail).toBe("Codex · This Mac · app · yard/fix-login-1a2b");
    // The full paths still match a search.
    expect(navigationEntries([s], context, "/work/app")[0]?.title).toBe("fix login");
    expect(navigationEntries([s], context, ".yard/wt")[0]?.title).toBe("fix login");
    // A session in place shows its folder's name.
    expect(navigationEntries([session("plain", { cwd: "/work/notes/" })], context, "")[0].detail).toBe("Codex · This Mac · notes");
  });
  test("page searches put matching destinations ahead of similarly named sessions", () => {
    const entries = navigationEntries([session("Settings work")], context, "settings");
    expect(entries[0].route).toEqual({ page: "settings" });
    expect(entries[1].route).toEqual({ page: "session", id: "Settings work" });
    expect(navigationEntries([], context, "Sessions")[0]?.route).toEqual({ page: "sessions" });
    expect(navigationEntries([], context, "archived sessions")[0]?.route).toEqual({ page: "archivedSessions" });
    expect(navigationEntries([], context, "import")[0].action).toBe("import");
  });
  test("mates are destinations; their conversations are not listed apart", () => {
    const withAgents = { ...context, agents: [{ id: "g0", name: "Scribe", about: "" }, { id: "g1", name: "Reviewer", about: "Reviews" }] };
    const rows = navigationEntries([session("chat", { agent: "g1" }), session("mine")], withAgents, "");
    expect(rows.filter((e) => e.group === "Sessions").map((e) => e.title)).toEqual(["mine"]);
    expect(rows.filter((e) => e.group === "Mates").map((e) => e.route)).toEqual([{ page: "agent", id: "g0" }, { page: "agent", id: "g1" }]);
    expect(navigationEntries([session("chat", { agent: "g1" })], withAgents, "review").map((e) => e.title)).toEqual(["Reviewer"]);
  });
  test("every sidebar page is a destination; Switchy's old name finds the mates", () => {
    expect(navigationEntries([], context, "agents")[0]?.route).toEqual({ page: "agents" });
    expect(navigationEntries([], context, "switchy")[0]?.route).toEqual({ page: "agents" });
  });
  test("the recent list leaves out archived sessions and runs, as the sidebar does, but search finds them", () => {
    const runs = Array.from({ length: 9 }, (_, i) => session(`Loop patrol · ${i}`, { automation: "patrol", archived: true, updatedAt: 100 + i }));
    const live = session("Loop patrol · live", { automation: "patrol", updatedAt: 200 });
    const pinned = session("pinned run", { automation: "patrol", pinned: true, updatedAt: 50 });
    const archived = session("put away", { archived: true, updatedAt: 300 });
    const work = [session("fix login", { updatedAt: 2 }), session("plan refactor", { updatedAt: 1 })];
    const recent = navigationEntries([...runs, live, pinned, archived, ...work], context, "").filter((e) => e.group === "Sessions");
    expect(recent.map((e) => e.title)).toEqual(["pinned run", "fix login", "plan refactor"]);
    expect(navigationEntries([...runs, archived, ...work], context, "loop patrol 3")[0]?.title).toBe("Loop patrol · 3");
    expect(navigationEntries([...runs, archived, ...work], context, "put away")[0]?.title).toBe("put away");
  });
  test("the recent list is bounded, but search finds older sessions", () => {
    const sessions = Array.from({ length: 20 }, (_, i) => session(`session-${i}`, { updatedAt: i }));
    expect(navigationEntries(sessions, context, "").filter((e) => e.group === "Sessions")).toHaveLength(8);
    expect(navigationEntries(sessions, context, "session-0")[0].title).toBe("session-0");
  });
});

test("navigation shortcut preserves Mac Ctrl+K, modifiers, repeats and composition", () => {
  const key = { key: "k", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false };
  expect(navigationShortcut(key, true)).toBe(true);
  expect(navigationShortcut({ ...key, metaKey: false, ctrlKey: true }, false)).toBe(true);
  expect(navigationShortcut({ ...key, metaKey: false, ctrlKey: true }, true)).toBe(false);
  for (const patch of [{ shiftKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }, { key: "j" }]) {
    expect(navigationShortcut({ ...key, ...patch }, true)).toBe(false);
  }
});

test("Cmd-[ and Cmd-] go back and forward; Ctrl off Apple platforms, except in a terminal", () => {
  const back = { key: "[", code: "BracketLeft", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false };
  const forward = { ...back, key: "]", code: "BracketRight" };
  expect(historyShortcut(back, true)).toBe("back");
  expect(historyShortcut(forward, true)).toBe("forward");
  // Held down, it keeps walking, as a browser's own Back does.
  expect(historyShortcut({ ...back, repeat: true }, true)).toBe("back");
  // Ctrl-[ is Escape on a Mac too; only Cmd walks the history there.
  expect(historyShortcut({ ...back, metaKey: false, ctrlKey: true }, true)).toBeUndefined();
  expect(historyShortcut({ ...back, metaKey: false, ctrlKey: true }, false)).toBe("back");
  expect(historyShortcut({ ...forward, metaKey: false, ctrlKey: true }, false)).toBe("forward");
  // A terminal reads Ctrl-[ as Escape: it keeps the key. Cmd never reaches the shell.
  expect(historyShortcut({ ...back, metaKey: false, ctrlKey: true }, false, true)).toBeUndefined();
  expect(historyShortcut(back, true, true)).toBe("back");
  // Shift gives { and } (a browser's tab switch), Option other characters.
  for (const patch of [{ shiftKey: true, key: "{" }, { altKey: true }, { isComposing: true }, { metaKey: false }, { key: "p", code: "KeyP" }, { metaKey: true, ctrlKey: true }]) {
    expect(historyShortcut({ ...back, ...patch }, true)).toBeUndefined();
  }
  // The character on the key decides (Brazilian ABNT2 types [ on the key a
  // US keyboard has ] on). A non-Latin layout has no [ to press, so the key
  // where a US keyboard has it stands in, as browsers do for their own Back.
  expect(historyShortcut({ ...back, code: "BracketRight" }, true)).toBe("back");
  expect(historyShortcut({ ...back, key: "\u0445" }, true)).toBe("back");
  expect(historyShortcut({ ...forward, key: "\u044a" }, true)).toBe("forward");
  expect(historyShortcut({ ...back, key: "Dead" }, true)).toBeUndefined();
});

test("the highlight follows its entry when the list re-sorts", () => {
  const before = [{ id: "session-a" }, { id: "session-b" }, { id: "session-c" }];
  // c's turn started: it moves to the top while b stays highlighted.
  const after = [{ id: "session-c" }, { id: "session-a" }, { id: "session-b" }];
  expect(selectedIndex(before, "session-b")).toBe(1);
  expect(selectedIndex(after, "session-b")).toBe(2);
  expect(selectedIndex(after, null)).toBe(0);
  expect(selectedIndex(after, "session-gone")).toBe(0);
  expect(selectedIndex([], "session-b")).toBe(0);
});

describe("a host's mates in Cmd-K", () => {
  test("name their host and are found by it", () => {
    const context = { localName: "This Mac", hosts: [{ id: "h1", name: "server" }], agents: [{ id: "h1~g1", name: "On-call", handle: "On-call", about: "Watches the pager", host: "h1" }, { id: "g2", name: "Scribe", about: "" }] };
    const found = navigationEntries([], context, "server").filter((e) => e.group === "Mates");
    expect(found.map((e) => e.id)).toEqual(["agent-h1~g1"]);
    expect(found[0].detail).toBe("Watches the pager · server");
    expect(navigationEntries([], context, "scribe").find((e) => e.group === "Mates")?.detail).toBe("Mate");
  });
});
