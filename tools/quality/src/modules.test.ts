import { describe, expect, test } from "bun:test";
import { checkModules, modulePathOf, referencesIn } from "./modules";

const config = { edges: { slack: ["sessions"], sessions: [] as string[] }, dependencies: ["reqwest", "tokio", "serde_json", "rusqlite"] };
const useSessions = { "slack/application/run.rs": "use crate::sessions::Meta;" };
const rules = (sources: Record<string, string>) => checkModules({ ...useSessions, ...sources }, config).map((problem) => `${problem.rule}: ${problem.file}`);
const paths = (source: string, file = "slack/domain/a.rs") => referencesIn(source, file).map(({ path }) => path.join("::"));

describe("references", () => {
  test("a file's module path", () => {
    expect(modulePathOf("slack/domain/places.rs")).toEqual(["slack", "domain", "places"]);
    expect(modulePathOf("slack/mod.rs")).toEqual(["slack"]);
    expect(modulePathOf("main.rs")).toEqual([]);
  });

  test("nested use lists, aliases and self", () => {
    expect(paths("use crate::{sessions::{self, store::Store as S}, slack::*};")).toEqual([
      "crate::sessions",
      "crate::sessions::store::Store",
      "crate::slack::*",
    ]);
  });

  test("super resolves from the file and from inline modules", () => {
    expect(paths("use super::super::infra::api;")).toEqual(["crate::slack::infra::api"]);
    expect(paths("mod inner { fn f() { super::super::super::infra::go() } }")).toEqual(["crate::slack::infra::go"]);
  });

  test("paths inside macros and serde strings count", () => {
    expect(paths('fn f() { json!({ "a": crate::sessions::go() }) }')).toContain("crate::sessions::go");
    expect(paths('#[serde(default = "crate::sessions::go")] struct A;')).toContain("crate::sessions::go");
  });

  test("a visibility path is not a use", () => {
    expect(paths("pub(in crate::slack) fn f() {}")).toEqual([]);
  });
});

describe("layers", () => {
  test("a clean tree passes", () => {
    expect(
      rules({
        "slack/mod.rs": "mod domain; mod infra; pub use infra::api::send;",
        "slack/domain/a.rs": "use crate::shared::text::clip; use serde_json::Value;",
        "slack/infra/api.rs": "use crate::platform::clock::now_ms; use crate::slack::domain::a; use reqwest::Client;",
        "slack/application/b.rs": "use crate::app::App; use crate::sessions::Meta; use crate::slack::infra::api;",
        "transport/ws.rs": "use crate::slack::send;",
      }),
    ).toEqual([]);
  });

  test.each([
    ["domain on infra", "slack/domain/a.rs", "use crate::slack::infra::api;"],
    ["domain on infra through super", "slack/domain/a.rs", "use super::super::infra::api;"],
    ["domain on its own facade", "slack/domain/a.rs", "use crate::slack::send;"],
    ["domain on platform", "slack/domain/a.rs", "use crate::platform::clock::now_ms;"],
    ["domain on another module", "slack/domain/a.rs", "use crate::sessions::Meta;"],
    ["domain on App", "slack/domain/a.rs", "fn f(app: &crate::app::App) {}"],
    ["infra on application", "slack/infra/a.rs", "use crate::slack::application::run;"],
    ["infra on another module", "slack/infra/a.rs", "use crate::sessions::Meta;"],
    ["infra on App", "slack/infra/a.rs", "use crate::app::App;"],
    ["application past a facade", "slack/application/a.rs", "use crate::sessions::infra::store::Store;"],
    ["application on transport", "slack/application/a.rs", "use crate::transport::ws;"],
    ["shared on a module", "shared/text.rs", "use crate::sessions::Meta;"],
    ["shared on platform", "shared/text.rs", "use crate::platform::clock;"],
    ["platform on a module", "platform/keys.rs", "use crate::sessions::Meta;"],
    ["a glob of the crate root", "slack/application/a.rs", "use crate::*;"],
  ])("refuses %s", (_, file, source) => {
    expect(rules({ [file]: source })).toEqual([`layers: ${file}`]);
  });

  test("a use inside a test module counts too", () => {
    expect(rules({ "slack/domain/a.rs": "#[cfg(test)] mod tests { use crate::sessions::Meta; }" })).toEqual(["layers: slack/domain/a.rs"]);
  });
});

describe("pure domain", () => {
  test.each([
    "use std::fs;",
    "use std::{collections::HashMap, process::Command};",
    "fn f() { std::env::var(name); }",
    "use std::time::SystemTime;",
    "use tokio::sync::Mutex;",
    "use reqwest::Client;",
    "fn f() { chrono::Utc::now(); }",
    "use chrono::Local; fn f() { Local::now(); }",
    "fn f(p: &Path) -> bool { p.exists() }",
  ])("refuses %s", (source) => {
    expect(rules({ "slack/domain/a.rs": source })).toEqual(["pure-domain: slack/domain/a.rs"]);
  });

  test("a brace inside a string does not hide the code after a test module", () => {
    const tests = "#[cfg(test)] mod tests { fn f() { g(\"{\"); h('{'); } }";
    expect(rules({ "slack/domain/a.rs": `${tests} fn bad() { std::fs::read(p); }` })).toEqual(["pure-domain: slack/domain/a.rs"]);
  });

  test("parsing, durations and test code are fine", () => {
    expect(rules({ "slack/domain/a.rs": "use reqwest::Url; use std::time::Duration; #[cfg(test)] mod tests { fn f() { std::env::var(name); } }" })).toEqual([]);
  });
});

describe("modules", () => {
  test("a new edge and a stale edge both fail", () => {
    expect(rules({ "sessions/application/a.rs": "use crate::slack::send;" })).toEqual(["module-edges: sessions/application/a.rs"]);
    expect(checkModules({}, config).map((problem) => problem.message)).toEqual(["`slack` no longer uses `sessions`: remove the edge so it cannot come back"]);
  });

  test("files outside a module or layer fail", () => {
    expect(rules({ "misc.rs": "" })).toEqual(["known-module: misc.rs"]);
    expect(rules({ "slack/helpers.rs": "" })).toEqual(["known-layer: slack/helpers.rs"]);
  });

  test("a facade keeps its layers private and names its exports", () => {
    expect(rules({ "slack/mod.rs": "pub mod infra;" })).toEqual(["private-layers: slack/mod.rs"]);
    expect(rules({ "slack/mod.rs": "mod infra; pub use infra::api::*;" })).toEqual(["explicit-facade: slack/mod.rs"]);
    expect(rules({ "slack/mod.rs": "fn helper() {}" })).toEqual(["explicit-facade: slack/mod.rs"]);
  });
});
