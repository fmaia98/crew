import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const installer = resolve(import.meta.dir, "../../../scripts/install-hooks.sh");
let dir = "";

function run(cmd: string[], cwd = dir) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const result = Bun.spawnSync(cmd, { cwd, env: { ...clean, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
  return { code: result.exitCode, text: result.stdout.toString() + result.stderr.toString() };
}

const commit = (cwd = dir) => run(["git", "commit", "-q", "--allow-empty", "-m", "TEST"], cwd);

function trackHook(cwd: string, name: string, body: string) {
  mkdirSync(join(cwd, ".githooks"), { recursive: true });
  writeFileSync(join(cwd, ".githooks", name), `#!/bin/bash\n${body}\n`);
  chmodSync(join(cwd, ".githooks", name), 0o755);
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "TEST-hooks-"));
  run(["git", "init", "-q", "-b", "main"]);
  run(["git", "config", "user.name", "TEST"]);
  run(["git", "config", "user.email", "giovaniif@users.noreply.github.com"]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("commit hooks", () => {
  test("someone else's hook is left alone", () => {
    const own = join(dir, ".git/hooks/pre-commit");
    writeFileSync(own, "#!/bin/sh\nexit 0\n");
    expect(run([installer])).toMatchObject({ code: 1 });
    expect(existsSync(join(dir, ".git/hooks/commit-msg"))).toBe(false);
    rmSync(own);
  });

  test("a checkout without .githooks commits freely, twice installed", () => {
    expect(run([installer]).code).toBe(0);
    expect(run([installer]).code).toBe(0);
    expect(commit().code).toBe(0);
  });

  test("each worktree runs its own hooks", () => {
    const other = join(dir, "other");
    expect(run(["git", "worktree", "add", "-q", "-b", "other", other]).code).toBe(0);
    trackHook(other, "pre-commit", "echo refused >&2; exit 1");
    expect(commit(other)).toMatchObject({ code: 1, text: "refused\n" });
    expect(commit().code).toBe(0);
  });
});
