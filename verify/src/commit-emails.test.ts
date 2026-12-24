import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve(import.meta.dir, "../../scripts/check-commit-emails.sh");
const OWNER = "giovaniif@users.noreply.github.com";
const STRANGER = "giovani@users.noreply.github.com";
let dir = "";

function run(cmd: string[], env: Record<string, string> = {}) {
  // The caller's own GIT_* (a hook, a rebase) must not reach the test repository.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const r = Bun.spawnSync(cmd, {
    cwd: dir,
    env: { ...clean, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", ...env },
  });
  return { code: r.exitCode, err: r.stderr.toString() };
}
const commit = (config: string[], args: string[], env = {}) => run(["git", ...config, "commit", "-q", "--allow-empty", ...args], env);
const range = () => run([script, "--range", "HEAD~1..HEAD"]);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "TEST-commit-emails-"));
  run(["git", "init", "-q", "-b", "main"]);
  run(["git", "config", "user.name", "TEST"]);
  run(["git", "config", "user.email", OWNER]);
  expect(commit([], ["-m", "TEST first"]).code).toBe(0);
  expect(run([script, "--install"]).code).toBe(0);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("commit emails", () => {
  const bad: [string, string[], string[], Record<string, string>][] = [
    ["-c user.email", ["-c", `user.email=${STRANGER}`], ["-m", "TEST"], {}],
    ["--author", [], ["-m", "TEST", "--author", `Giovani <${STRANGER}>`], {}],
    ["GIT_AUTHOR_EMAIL", [], ["-m", "TEST"], { GIT_AUTHOR_EMAIL: STRANGER }],
    ["GIT_COMMITTER_EMAIL", [], ["-m", "TEST"], { GIT_COMMITTER_EMAIL: STRANGER }],
    ["a co-author line", [], ["-m", `TEST\n\nCo-authored-by: Giovani <${STRANGER}>`], {}],
  ];
  for (const [name, config, args, env] of bad) {
    test(`${name} with a stranger's address is refused by the hook and by CI`, () => {
      const hook = commit(config, args, env);
      expect(hook.code).not.toBe(0);
      expect(hook.err).toContain(STRANGER);
      // An agent can skip the hook; the range check still finds it.
      expect(commit(config, [...args, "--no-verify"], env).code).toBe(0);
      const ci = range();
      expect(ci.code).toBe(1);
      expect(ci.err).toContain(STRANGER);
    });
  }

  test("the owner, an agent co-author and an id-form noreply address pass", () => {
    const msg = "TEST\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nCo-authored-by: X <123+someone@users.noreply.github.com>";
    expect(commit([], ["-m", msg])).toEqual({ code: 0, err: "" });
    expect(range()).toEqual({ code: 0, err: "" });
  });

  test("a range that does not exist fails instead of passing", () => {
    expect(run([script, "--range", "nope..HEAD"]).code).not.toBe(0);
  });
});
