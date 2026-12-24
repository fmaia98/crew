import { describe, expect, test } from "bun:test";
import type { Agent, SessionMeta } from "@/shared/api";
import {
  agentChoice,
  agentOf,
  agentStatus,
  agentsAttention,
  agentWhere,
  cleanName,
  handleBase,
  handleFor,
  handleOf,
  hostChange,
  initial,
  insertMention,
  isAgentConversation,
  isEarlierConversation,
  keptNote,
  leadingMention,
  matchAgents,
  mentionAt,
  moveNote,
  nameProblem,
  onHost,
  originLabel,
  runsOn,
} from "./agents";
import { AGENT_FACES, blinkDelay, FACES, faceOf } from "./faces";

const agent = (id: string, name: string, extra: Partial<Agent> = {}): Agent => ({
  id,
  name,
  color: "blue",
  face: "",
  about: "",
  engine: "codex",
  model: "",
  effort: "",
  account: "default",
  cwd: "",
  permission: "ask",
  instructions: "",
  memory: "",
  chat: null,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const agents = [agent("g0", "Scribe"), agent("g1", "Reviewer"), agent("g2", "Release-bot")];
const session = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta => ({
  id,
  title: id,
  engine: "codex",
  model: "fake-fast",
  effort: "low",
  cwd: "/w",
  status: "idle",
  host: "local",
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

describe("mentions", () => {
  test("the @word under the caret, at the start or after a space", () => {
    expect(mentionAt("@sc", 3)).toEqual({ start: 0, query: "sc" });
    expect(mentionAt("ask @", 5)).toEqual({ start: 4, query: "" });
    expect(mentionAt("mail@host", 9)).toBeNull();
    expect(mentionAt("@scribe is", 10)).toBeNull();
  });
  test("names that start with the query come first", () => {
    expect(matchAgents(agents, "re").map((a) => a.name)).toEqual(["Reviewer", "Release-bot"]);
    expect(matchAgents(agents, "bot").map((a) => a.name)).toEqual(["Release-bot"]);
    expect(matchAgents(agents, "").length).toBe(3);
  });
  test("picking one replaces the query and leaves the caret after a space", () => {
    expect(insertMention("@sc what runs?", 0, 3, "Scribe")).toEqual({ text: "@Scribe what runs?", caret: 8 });
    expect(insertMention("hi @re", 3, 6, "Reviewer")).toEqual({ text: "hi @Reviewer ", caret: 13 });
  });
  test("a message that starts with an agent's @Name goes to it, without the mention", () => {
    expect(leadingMention("@scribe what is running?", agents)).toEqual({ agent: agents[0], rest: "what is running?" });
    expect(leadingMention("  @Reviewer\nlook at #12", agents)?.rest).toBe("look at #12");
    expect(leadingMention("@nobody hi", agents)).toBeNull();
    expect(leadingMention("ask @scribe later", agents)).toBeNull();
    expect(leadingMention("@scribes", agents)).toBeNull();
  });
  const triage = agent("g3", "Custom Domains Triage", { handle: "Custom-Domains-Triage" });
  const spaced = [...agents, triage];
  test("a spaced name is offered for any of its words and inserted as its handle", () => {
    expect(matchAgents(spaced, "dom").map((a) => a.id)).toEqual(["g3"]);
    expect(matchAgents(spaced, "custom-d").map((a) => a.id)).toEqual(["g3"]);
    expect(matchAgents(spaced, "riage").map((a) => a.id)).toEqual(["g3"]);
    expect(mentionAt("hi @Custom-Do", 13)).toEqual({ start: 3, query: "Custom-Do" });
    expect(insertMention("@dom fix it", 0, 4, handleOf(triage))).toEqual({ text: "@Custom-Domains-Triage fix it", caret: 23 });
  });
  test("a leading @handle goes to the agent; its name as typed does not", () => {
    expect(leadingMention("@custom-domains-triage look at x.dev", spaced)).toEqual({ agent: triage, rest: "look at x.dev" });
    expect(leadingMention("@Custom Domains Triage look", spaced)).toBeNull();
    expect(handleOf(agents[1])).toBe("Reviewer");
    expect(leadingMention("@Release-bot ship", spaced)?.agent.id).toBe("g2");
  });
});

test("handles: one mentionable word made from the name, numbered when taken, kept while it fits", () => {
  for (const [name, handle] of [
    ["Custom Domains Triage", "Custom-Domains-Triage"],
    ["Reviewer", "Reviewer"],
    ["pr-review_2", "pr-review_2"],
    ["  Release -- bot! ", "Release-bot"],
    ["2fast 4you", "fast-4you"],
    ["🚀 Deployer", "Deployer"],
    ["Revisão & co.", "Revisão-co"],
    ["!!!", "agent"],
  ]) {
    expect(handleBase(name)).toBe(handle);
  }
  const list = [agent("g1", "Reviewer", { handle: "Reviewer" }), agent("g2", "Reviewer two", { handle: "Reviewer-2" })];
  expect(handleFor("reviewer!", list)).toBe("reviewer-3");
  expect(handleFor("Docs Bot", list)).toBe("Docs-Bot");
  expect(handleFor("Reviewer", list, "g1")).toBe("Reviewer");
  expect(handleFor("Reviewer!", list, "g2")).toBe("Reviewer-2");
  expect(handleFor("Proofreader", list, "g2")).toBe("Proofreader");
});

test("faces: its own, else a steady one from its id; each in parts that move", () => {
  expect(faceOf(agent("g1", "Reviewer", { face: "wink" }))).toBe("wink");
  const picked = faceOf(agent("g7", "Docs"));
  expect(AGENT_FACES).toContain(picked);
  expect(faceOf(agent("g7", "Renamed"))).toBe(picked);
  expect(AGENT_FACES).toContain(faceOf(agent("g7", "Docs", { face: "moustache" as Agent["face"] })));
  for (const f of AGENT_FACES) expect(FACES[f].eyes && FACES[f].mouth.d).toBeTruthy();
  expect(blinkDelay("g1")).toBe(blinkDelay("g1"));
  expect(new Set(["g1", "g2", "g3", "g4"].map(blinkDelay)).size).toBeGreaterThan(1);
  for (const id of ["g1", "x", ""]) expect(blinkDelay(id) <= 0 && blinkDelay(id) > -5.2).toBe(true);
});

test("names: display text up to 40 characters, unique, the rule said before yardd refuses", () => {
  expect(nameProblem("Helper", agents)).toBeNull();
  expect(nameProblem("Reviewer", agents, "g1")).toBeNull();
  expect(nameProblem("reviewer", agents)).toContain("already called");
  expect(nameProblem("Custom Domains Triage", agents)).toBeNull();
  expect(nameProblem("Revisão & co. 🚀", agents)).toBeNull();
  expect(nameProblem("  reviewer  ", agents)).toContain("already called");
  expect(nameProblem("", agents)).toBe("Give it a name.");
  expect(nameProblem("   ", agents)).toBe("Give it a name.");
  expect(nameProblem("x".repeat(40), agents)).toBeNull();
  expect(nameProblem("x".repeat(41), agents)).toContain("40");
  expect(nameProblem("look\u202ealike", agents)).toContain("invisible");
  expect(cleanName("  Custom   Domains\tTriage ")).toBe("Custom Domains Triage");
  expect(initial(" scribe")).toBe("S");
});

test("an agent's conversation is the hub's, and stays out of the sidebar", () => {
  expect(agentOf(agents, session("s1", { agent: "g1" }))?.name).toBe("Reviewer");
  expect(agentOf(agents, session("box~s2", { agent: "g1", host: "box" }))).toBeUndefined();
  expect(agentOf(agents, session("s3"))).toBeUndefined();
  expect(isAgentConversation(session("s1", { agent: "g1" }), agents)).toBe(true);
  expect(isAgentConversation(session("box~s2", { agent: "g1", host: "box" }), agents)).toBe(false);
  expect(isAgentConversation(session("s3"), agents)).toBe(false);
  expect(isAgentConversation(session("s4", { agent: "g-hub" }), agents)).toBe(false);
});

test("an agent on a remote host: its conversation and the ones it left are found by id", () => {
  const far = agent("g9", "Far", { host: "box", chat: "box~s7", previous: ["s1", "box~s5"] });
  const list = [...agents, far];
  expect(agentOf(list, session("box~s7", { host: "box", agent: "g9" }))?.name).toBe("Far");
  expect(agentOf(list, session("box~s5", { host: "box" }))?.name).toBe("Far");
  expect(isAgentConversation(session("box~s7", { host: "box", agent: "g9" }), list)).toBe(true);
  expect(isAgentConversation(session("box~s8", { host: "box", agent: "g9" }), list)).toBe(false);
  expect(isEarlierConversation(far, "box~s7")).toBe(false);
  expect(isEarlierConversation(far, "box~s5")).toBe(true);
  expect(isEarlierConversation(far, "s1")).toBe(true);
  expect(isEarlierConversation(agents[1], "s1")).toBe(false);
});

test("where it works and what a move does, in words that name the host only when it is not this one", () => {
  const name = (h: string) => (h === "local" ? "This Mac" : h === "box" ? "TEST-box" : h);
  expect(agentWhere(agent("g1", "A"), name, "~/app")).toBe("its own folder");
  expect(agentWhere(agent("g1", "A", { cwd: "/w/app" }), name, "~/app")).toBe("~/app");
  expect(agentWhere(agent("g1", "A", { host: "box" }), name, "")).toBe("its own folder on TEST-box");
  expect(agentWhere(agent("g1", "A", { host: "box", cwd: "/srv/app" }), name, "/srv/app")).toBe("/srv/app on TEST-box");
  expect(moveNote(undefined, "box", name)).toBeNull();
  expect(moveNote(agent("g1", "A"), "local", name)).toBeNull();
  expect(moveNote(agent("g1", "A", { host: "box" }), "box", name)).toBeNull();
  expect(moveNote(agent("g1", "A"), "box", name)).toBe("It moves to TEST-box.");
  expect(moveNote(agent("g1", "A", { chat: "s1" }), "box", name)).toBe(
    "Its conversation stays on This Mac, readable. The next message starts a new one on TEST-box with its notes and the latest messages.",
  );
});

test("the card's status line reads from the one conversation", () => {
  const now = 10 * 60_000;
  const a = agent("g1", "Reviewer", { chat: "s1" });
  expect(agentStatus(agent("g1", "Reviewer"), {}, now)).toEqual({ tone: "quiet", text: "No messages yet", sessionId: null });
  expect(agentStatus(a, { s1: session("s1", { status: "running" }) }, now).text).toBe("Working…");
  expect(agentStatus(a, { s1: session("s1", { status: "needs_approval" }) }, now)).toMatchObject({ tone: "approval", text: "Needs approval" });
  const answered = session("s1", { turnEndedAt: 5 * 60_000, lastTurn: "completed", lastMessage: "Merged it." });
  expect(agentStatus(a, { s1: answered }, now, 0)).toEqual({ tone: "answered", text: "Answered 5 min ago · Merged it.", sessionId: "s1" });
  expect(agentStatus(a, { s1: answered }, now, 5 * 60_000).tone).toBe("ok");
  expect(agentStatus(a, { s1: session("s1", { turnEndedAt: now, lastTurn: "failed" }) }, now).text).toBe("Failed just now");
  expect(agentStatus(a, {}, now).text).toBe("No messages yet");
  expect(agentStatus(a, { s1: session("s1", { status: "running" }) }, now, Infinity, "TEST-box")).toEqual({
    tone: "offline",
    text: "TEST-box is offline",
    sessionId: "s1",
  });
  expect(agentStatus(agent("g1", "Reviewer"), {}, now, Infinity, "TEST-box")).toEqual({ tone: "offline", text: "TEST-box is offline", sessionId: null });
});

test("the Agents row shows the most pressing state of any conversation", () => {
  const two = [agent("g1", "A", { chat: "s1" }), agent("g2", "B", { chat: "s2" })];
  const never = () => 0;
  const idle = session("s2");
  expect(agentsAttention(two, { s1: session("s1"), s2: idle }, never)).toBeNull();
  expect(agentsAttention(two, { s1: session("s1", { turnEndedAt: 5, lastTurn: "completed" }), s2: idle }, never)).toBeNull();
  expect(agentsAttention(two, { s1: session("s1", { status: "running" }), s2: session("s2", { status: "needs_approval" }) }, never)).toBe("approval");
  expect(agentsAttention(two, { s1: session("s1", { status: "running" }), s2: idle }, never)).toBe("working");
});

test("an agent that asked for the user says so until they look, on its card and the row", () => {
  const now = 10 * 60_000;
  const a = agent("g1", "Reviewer", { chat: "s1" });
  const asked = { message: "Need the  deploy\nkey", at: 5 };
  expect(agentStatus(a, { s1: session("s1", { needsYou: asked }) }, now)).toEqual({
    tone: "needsYou",
    text: "Needs you · Need the deploy key",
    sessionId: "s1",
  });
  expect(agentStatus(a, { s1: session("s1", { status: "running", needsYou: asked }) }, now).tone).toBe("needsYou");
  expect(agentStatus(a, { s1: session("s1", { status: "needs_approval", needsYou: asked }) }, now).tone).toBe("approval");
  const two = [a, agent("g2", "B", { chat: "s2" })];
  const never = () => 0;
  expect(agentsAttention(two, { s1: session("s1", { needsYou: asked }), s2: session("s2", { status: "running" }) }, never)).toBe("needsYou");
  expect(agentsAttention(two, { s1: session("s1", { needsYou: asked }), s2: session("s2", { status: "needs_approval" }) }, never)).toBe("approval");
  expect(agentsAttention(two, { s1: session("s1", { needsYou: null }), s2: session("s2") }, never)).toBeNull();
});

test("a message from another agent is badged with who sent it", () => {
  expect(originLabel(undefined)).toBeNull();
  expect(originLabel({ kind: "user" })).toBeNull();
  expect(originLabel({ kind: "agent", agentId: "g1", name: "Builder", hops: 1 })).toEqual({ text: "From @Builder", agentId: "g1" });
  expect(originLabel({ kind: "agentReply", agentId: "g2", name: "Reviewer", hops: 2 })).toEqual({ text: "Reply from @Reviewer", agentId: "g2" });
  expect(originLabel({ kind: "agent", agentId: "g1", name: "", hops: 1 })?.text).toBe("From another agent");
  expect(originLabel({ kind: "agent", agentId: "g3", name: "Custom Domains", handle: "Custom-Domains", hops: 1 })?.text).toBe("From @Custom-Domains");
  expect(originLabel({ kind: "slack", channel: "C1", channelName: "#ops", userName: "Gio" })?.text).toBe("From Gio on Slack · #ops");
  expect(originLabel({ kind: "mail" })).toBeNull();
});

test("how it runs, in the pickers' words", () => {
  const models = { codex: [{ id: "fake-fast", name: "Fake Fast", efforts: ["low"] }] };
  expect(runsOn(agent("g", "A", { model: "fake-fast", effort: "low" }), models, "Ask first")).toBe("Fake Fast · Low · Ask first");
  expect(runsOn(agent("g", "A"), models, "Plan only")).toBe("Fake Fast · Plan only");
  expect(runsOn(agent("g", "A"), {}, "Plan only")).toBe("Codex default · Plan only");
  expect(runsOn(agent("g", "A", { model: "fake-fast", effort: "low" }), models, "Ask first", "TEST-Work")).toBe("Fake Fast · TEST-Work · Low · Ask first");
});

test("the box's pickers show the agent's model, or the host's default, and a host change keeps what the new host has", () => {
  const models = {
    codex: [
      { id: "fake-fast", name: "Fake Fast", efforts: ["low", "high"], defaultEffort: "low" },
      { id: "fake-deep", name: "Fake Deep", efforts: ["high"], isDefault: true },
    ],
  };
  expect(agentChoice(agent("g", "A", { model: "fake-fast", effort: "high" }), models)).toEqual({ engine: "codex", model: "fake-fast", effort: "high" });
  expect(agentChoice(agent("g", "A", { model: "fake-fast", effort: "max" }), models)).toEqual({ engine: "codex", model: "fake-fast", effort: "low" });
  expect(agentChoice(agent("g", "A"), models)).toEqual({ engine: "codex", model: "fake-deep", effort: "high" });
  expect(agentChoice(agent("g", "A", { model: "gone", effort: "low" }), models)).toEqual({ engine: "codex", model: "gone", effort: "low" });
  const far = agent("g", "A", { model: "fake-fast", account: "a1", cwd: "/w/proj" });
  expect(hostChange(far, "box", models, ["default", "a1"])).toEqual({ host: "box", cwd: "", model: "fake-fast", account: "a1" });
  expect(hostChange(far, "box", {}, ["default"])).toEqual({ host: "box", cwd: "", model: "", account: "default" });
});

describe("agents that live on their host", () => {
  const far = agent("h1~g7", "Far", { host: "h1", chat: "h1~s3" });
  test("a host's agent's conversation is its own, by its prefixed id", () => {
    expect(agentOf([far], session("h1~s3", { host: "h1" }))?.id).toBe("h1~g7");
    expect(isAgentConversation(session("h1~s4", { host: "h1", agent: "g7" }), [far])).toBe(false);
  });
  test("names count per host", () => {
    const both = [agent("g1", "Reviewer"), agent("h1~g2", "Reviewer", { host: "h1" })];
    expect(onHost(both, "h1").map((a) => a.id)).toEqual(["h1~g2"]);
    expect(nameProblem("Reviewer", onHost(both, "local"), "g9")).toContain("already called");
    expect(nameProblem("Reviewer", onHost(both, "h2"), "g9")).toBeNull();
  });
  test("an agent kept for an older host says to update it", () => {
    const kept = agent("g5", "On-call", { host: "h1" });
    const hosts = [{ id: "h1", name: "box", kind: "direct" as const, status: "connected" as const, ownAgents: false }];
    expect(keptNote(kept, hosts)).toContain("Use Update Crew on box's card");
    expect(keptNote(kept, [{ ...hosts[0], ownAgents: true }])).toBeNull();
    expect(keptNote(kept, [{ ...hosts[0], ownAgents: undefined }])).toBeNull();
    expect(keptNote(far, hosts)).toBeNull();
    expect(keptNote(agent("g6", "Here"), hosts)).toBeNull();
    const refused = agent("g7", "On-call", { host: "h1", handOverError: "box runs On-call for another Mac, which keeps its record." });
    expect(keptNote(refused, [{ ...hosts[0], ownAgents: true }])).toBe(
      "On-call could not move to box: box runs On-call for another Mac, which keeps its record.",
    );
  });
});
