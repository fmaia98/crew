import { join } from "node:path";
import { chromium } from "playwright";
import { pngSize } from "./browser";
import { type Args, ensureDir, need, ROOT, run, STATE, str } from "./common";
import { fail, type Result, Usage } from "./out";
import { SECRET_TEXT } from "./secrets";

const escapeHtml = (text: string) => text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

const ESCAPE = String.fromCharCode(27);
const ANSI = new RegExp(`${ESCAPE}(\\[[0-9;?]*[ -/]*[@-~]|\\][^\\u0007]*\\u0007)`, "g");

export function terminalLines(output: string, limit: number): string[] {
  const lines = output
    .replace(ANSI, "")
    .split("\n")
    .map((line) => line.replace(/\r$/, "").split("\r").at(-1)!.trimEnd());
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  if (lines.length <= limit) return lines;
  return [`… ${lines.length - limit} earlier lines not shown`, ...lines.slice(-limit)];
}

export function terminalHtml(command: string, lines: string[], exit: number): string {
  return `<!doctype html><html><head><style>
    body { margin: 0; background: #fff; }
    #sheet { display: inline-block; min-width: 640px; max-width: 1180px; padding: 16px 20px; background: #16181d; color: #e3e5e8;
      font: 13px/1.55 ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace; }
    pre { margin: 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
    .command { color: #fff; font-weight: 600; }
    .exit { margin-top: 10px; color: ${exit === 0 ? "#7fd18b" : "#ff8f8f"}; }
  </style></head><body><div id="sheet"><pre class="command">$ ${escapeHtml(command)}</pre><pre>${escapeHtml(lines.join("\n"))}</pre><pre class="exit">exit ${exit}</pre></div></body></html>`;
}

export async function term(a: Args): Promise<Result> {
  const command = need(a, "cmd");
  const limit = Number(str(a, "lines", "40"));
  if (!Number.isInteger(limit) || limit < 1) throw new Usage("--lines takes a positive number");
  const out = str(a, "out") ?? join(ensureDir(join(STATE, "term")), `term-${Date.now()}.png`);
  if (!out.endsWith(".png")) throw new Usage("--out is the image file to write, ending in .png");
  const result = run(["bash", "-c", `exec 2>&1; ${command}`], { cwd: ROOT, timeoutMs: 1800000 });
  const lines = terminalLines(result.out, limit);
  if (SECRET_TEXT.test(`${command}\n${lines.join("\n")}`)) fail("secret-in-output", "the output looks like it holds a credential, so no image was made");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1240, height: 900 } });
    await page.setContent(terminalHtml(command, lines, result.code));
    await page.locator("#sheet").screenshot({ path: out });
  } finally {
    await browser.close();
  }
  return {
    ok: true,
    out,
    exit: result.code,
    size: pngSize(out),
    hint: "look at it, then `tools/verify/yv assets push` it and put the Markdown in the PR body",
  };
}
