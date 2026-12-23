import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { computerFor } from "./App";
import { GitHubCard, githubSection } from "./GitHubLogin";
import { isPaste } from "./keysyms";
import type { Agent, SessionMeta } from "./protocol";
import { initial, type Actions, type State } from "./store";

const withEngines = (engines: object): State => ({ ...initial, connected: true, engines: { local: engines as State["engines"][string] } });
const github = (loggedIn: boolean, installed = true) => withEngines({ github: { installed, loggedIn, account: loggedIn ? "octo" : null, error: null } });

test("GitHub is listed as a connector, where its login says", () => {
  expect(githubSection(github(true), "local", "")).toBe("connected");
  expect(githubSection(github(false), "local", "pull req")).toBe("available");
  expect(githubSection(github(true), "local", "linear")).toBeNull();
  expect(githubSection(github(false, false), "local", "")).toBeNull();
  const card = (state: State) => renderToStaticMarkup(<GitHubCard state={state} actions={{} as Actions} host="local" />);
  expect(card(github(true))).toContain("octo");
  expect(card(github(false))).toContain("Connect GitHub");
});

test("a conversation offers the computer only where its agent may use it", () => {
  const state = withEngines({ computer: { missing: [] } });
  const meta = { id: "s1" } as SessionMeta;
  const mate = (mcp: string[] | null) => ({ id: "g1", mcp }) as Agent;
  expect(computerFor(meta, state)).toBe(true);
  expect(computerFor(meta, state, mate(["crew-computer"]))).toBe(true);
  expect(computerFor(meta, state, mate(null))).toBe(false);
  expect(computerFor({ ...meta, host: "h1" } as SessionMeta, state)).toBe(false);
  expect(computerFor({ ...meta, slackAccess: { id: "U1" } }, state)).toBe(false);
  expect(computerFor(meta, withEngines({ computer: { missing: ["Xvnc"] } }))).toBe(false);
});

test("this device's paste is Cmd+V on a Mac and Ctrl+V elsewhere", () => {
  const key = (k: object) => ({ key: "v", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...k });
  expect(isPaste(key({ metaKey: true }), true)).toBe(true);
  expect(isPaste(key({ ctrlKey: true }), true)).toBe(false);
  expect(isPaste(key({ ctrlKey: true }), false)).toBe(true);
  expect(isPaste(key({ ctrlKey: true, shiftKey: true, key: "V" }), false)).toBe(false);
});
