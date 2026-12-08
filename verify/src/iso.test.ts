// `--scripted-claude`: a real-engine iso whose Claude engine is the scripted
// sidecar, so the design chain (docs/VISUAL_TOOLS.md, W1) runs without a real
// Claude turn. The flag decides env only; what it writes is checked here.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "./common";
import { isoUp, scriptedClaude } from "./iso";

describe("scriptedClaude", () => {
  test("puts the fake claude first on PATH and starts the fake sidecar", () => {
    const dir = mkdtempSync(join(tmpdir(), "yv-scripted-"));
    try {
      const { env } = scriptedClaude(dir);
      const bin = join(dir, "scripted-claude");
      expect(env.PATH.split(":")[0]).toBe(bin);
      expect(env.YARD_SIDECAR.endsWith(join("fake-codex", "yard-claude"))).toBe(true);
      // Its login state lives beside it, as the fake's does in fake mode.
      expect(existsSync(join(dir, "claude-logged-in"))).toBe(true);
      const shim = readFileSync(join(bin, "claude"), "utf8");
      expect(shim.startsWith("#!/bin/sh\n")).toBe(true);
      expect(shim).toContain(`FAKE_CODEX_DIR="${dir}"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("is for real engines: a fake iso already scripts Claude", async () => {
    const a = parseArgs(["--name", "scripted-test", "--engines", "fake", "--scripted-claude"], ["scripted-claude"]);
    await expect(isoUp(a)).rejects.toThrow(/--scripted-claude runs the scripted Claude engine beside real Codex/);
  });
});
