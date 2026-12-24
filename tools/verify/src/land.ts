import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Args, ensureDir, git, gitOut, nowIso, REPO, ROOT, run, SHARED, str } from "./common";
import { load as loadBundle, verifyBundle } from "./evidence";
import { AGENT_MARK, checksSummary, gh, ghJson, landConfig, latestVerdict, prNumber, prView, threads } from "./gh";
import { notify } from "./notify";
import { fail, type Result, Usage } from "./out";
import { SECRET_TEXT } from "./secrets";
import { visualProblems } from "./visuals";

const LEDGER = () => join(ensureDir(SHARED), "land-ledger.jsonl");

export interface PrFile {
  filename: string;
  status: string;
  previous_filename?: string;
  patch?: string;
  additions: number;
  deletions: number;
}

export interface Blocker {
  code: string;
  msg: string;
}

const DESTRUCTIVE_SQL: [RegExp, string][] = [
  [/\bDROP\s+(TABLE|COLUMN|INDEX|VIEW|TRIGGER)\b/i, "DROP"],
  [/\bTRUNCATE\b/i, "TRUNCATE"],
  [/\bDELETE\s+FROM\b/i, "DELETE FROM"],
  [/\bUPDATE\s+["`\w.]+\s+SET\b/i, "UPDATE … SET"],
  [/\bALTER\s+TABLE\b[\s\S]{0,200}?\b(RENAME|DROP|ALTER\s+COLUMN|TYPE)\b/i, "ALTER TABLE rename/drop/type change"],
  [/\bALTER\s+TABLE\b/i, "ALTER TABLE"],
];

const IRREVERSIBLE_PATHS: [RegExp, string][] = [
  [/^Dockerfile$|^docker-compose\.ya?ml$|^\.dockerignore$/, "container image / deployment"],
  [/^scripts\/(install-host|remote-install|release)\.sh$/, "installer or release script (runs on users' machines)"],
  [/^apps\/desktop\/src-tauri\/tauri\.(conf|bundle)\.json$/, "app bundle/updater config (updater key, identifiers)"],
  [/\.plist$|entitlements/, "signing entitlements"],
  [/^\.github\/scripts\//, "signing and release scripts"],
  [/(^|\/)\.env(\.|$)|\.pem$|\.key$|\.p12$|id_(rsa|ed25519)/, "secrets or env file"],
  [/^apps\/daemon\/src\/sessions\/infra\/store\.rs$/, "SQLite schema and persistence (user data)"],
];

const SELF_OR_CI: [RegExp, string][] = [
  [/^\.github\//, "CI workflows"],
  [/(^|\/)CODEOWNERS$/, "CODEOWNERS"],
  [/^tools\/verify\/(?!features\/)/, "the verification CLI or the land gate"],
  [/^\.(agents|claude)\//, "agent skills (verify, babysit, patrol)"],
  [/^(CLAUDE|AGENTS)\.md$/, "agent instructions"],
  [
    /^tools\/quality\/|^\.githooks\/|^(biome|package)\.json$|^(rustfmt|bunfig)\.toml$|^\.coderabbit\.yaml$|^\.?cubic\.yaml$|^apps\/daemon\/modules\.json$/,
    "the architecture, comment and lint checks",
  ],
  [/^apps\/daemon\/tests\/fake-codex\//, "the scripted engines the map and tests trust"],
];

const DATA_LOSS: [RegExp, string][] = [
  [/remove_dir_all|rm\s+-rf|fs::remove_file/, "deletes files"],
  [/worktree["',\s]+remove["',\s]+--force|"--force"|"-D"|branch\s+-D/, "forced git removal"],
];

export const BOUNDARY_FILES = /^apps\/daemon\/src\/(main|transport\/ws|platform\/web_origins)\.rs$/;
const SECURITY: [RegExp, string][] = [[/YARD_BIND|YARD_ALLOW_ORIGIN|allow_origin|Origin|0\.0\.0\.0|\bHost\b.*header/i, "bind address or Origin check"]];

export function addedNonTest(filename: string, patch: string | undefined): string[] {
  if (/(^|\/)tests?\//.test(filename)) return [];
  const out: string[] = [];
  let inTests = false;
  let inTestHunk = false;
  for (const l of (patch ?? "").split("\n")) {
    if (l.startsWith("@@")) {
      inTestHunk = /^@@ [^@]*@@ +mod tests\s*\{/.test(l);
      continue;
    }
    if (inTestHunk && /^.\S/.test(l)) inTestHunk = false;
    if (inTestHunk) continue;
    if (/#\[cfg\(test\)\]/.test(l) && !l.startsWith("-")) inTests = true;
    if (l.startsWith("+") && !l.startsWith("+++") && !inTests) out.push(l.slice(1));
  }
  return out;
}

const lines = (patch: string | undefined, sign: "+" | "-") =>
  (patch ?? "")
    .split("\n")
    .filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3)))
    .map((l) => l.slice(1));

const areaOf = (path: string) => /^(apps|packages|tools)\/[^/]+(?=\/)/.exec(path)?.[0] ?? path.split("/")[0];

export function scanFiles(files: PrFile[]): { blockers: Blocker[]; category: string; touched: Record<string, number> } {
  const blockers: Blocker[] = [];
  const add = (code: string, msg: string) => blockers.push({ code, msg });
  const touched: Record<string, number> = {};
  for (const f of files) {
    const paths = [f.filename, f.previous_filename].filter(Boolean) as string[];
    const area = areaOf(f.filename);
    touched[area] = (touched[area] ?? 0) + f.additions + f.deletions;
    if (f.patch === undefined && f.status !== "removed" && !(f.status === "renamed" && f.additions + f.deletions === 0)) {
      add("unscanned-file", `${f.filename}: no patch from the API (binary or too large), so it was not scanned`);
    }
    for (const p of paths) {
      for (const [re, why] of IRREVERSIBLE_PATHS) if (re.test(p)) add("irreversible", `${p}: ${why}`);
      for (const [re, why] of SELF_OR_CI) if (re.test(p)) add("self-or-ci", `${p}: ${why}`);
    }
    const plus = lines(f.patch, "+");
    const minus = lines(f.patch, "-");
    const joined = plus.join("\n");
    const code = /\.(rs|ts|tsx|js|sql|sh)$/.test(f.filename);
    if (code) for (const [re, what] of DESTRUCTIVE_SQL) if (re.test(joined)) add("destructive-sql", `${f.filename}: adds ${what}`);
    if (code && /^apps\/daemon\/|^scripts\//.test(f.filename)) {
      const real = addedNonTest(f.filename, f.patch).join("\n");
      for (const [re, what] of DATA_LOSS) if (re.test(real)) add("data-loss", `${f.filename}: ${what}`);
    }
    if (BOUNDARY_FILES.test(f.filename))
      for (const [re, what] of SECURITY) if (re.test(`${joined}\n${minus.join("\n")}`)) add("security-boundary", `${f.filename}: touches the ${what}`);
    if (SECRET_TEXT.test(joined)) add("secret", `${f.filename}: an added line looks like a credential`);
    if (/^tools\/verify\/features\/.*\.md$/.test(f.filename)) {
      const gone = minus.filter((l) => l.startsWith("### ")).filter((l) => !plus.includes(l));
      if (f.status === "removed") add("recipe-removed", `${f.filename}: a whole feature-map area is deleted`);
      for (const g of gone) add("recipe-removed", `${f.filename}: recipe "${g.slice(4)}" removed or renamed`);
    }
  }
  const total = files.reduce((n, f) => n + f.additions + f.deletions, 0);
  const code = files.filter((f) => !f.filename.startsWith("tools/verify/features/"));
  const areas = [...new Set((code.length ? code : files).map((f) => areaOf(f.filename)))];
  const only = (...xs: string[]) => areas.every((a) => xs.includes(a));
  const docsOnly = files.every((f) => /\.md$/.test(f.filename) && !/^tools\/verify\//.test(f.filename) && !/^(CLAUDE|AGENTS)\.md$/.test(f.filename));
  const cfg = landConfig();
  const small = total <= (cfg.smallLines ?? 200);
  const category = docsOnly
    ? "docs"
    : only("tools/verify") && files.every((f) => f.filename.startsWith("tools/verify/features/"))
      ? "feature-map"
      : only("apps/web")
        ? `ui-fix-${small ? "small" : "large"}`
        : only("apps/daemon")
          ? `daemon-fix-${small ? "small" : "large"}`
          : only("packages/claude-sidecar")
            ? `sidecar-fix-${small ? "small" : "large"}`
            : `mixed-${small ? "small" : "large"}`;
  return { blockers: dedupe(blockers), category, touched };
}

export function recipesDeclaredRemoved(body: string): string[] {
  const m = body.match(/^##\s+Recipes removed\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (!m) return [];
  return [...m[1].matchAll(/^\s*[-*]\s+`([^`]+)`/gm)].map((x) => x[1].trim());
}

function dedupe(b: Blocker[]): Blocker[] {
  const seen = new Set<string>();
  return b.filter((x) => !seen.has(x.code + x.msg) && seen.add(x.code + x.msg));
}

function prFiles(n: number): PrFile[] {
  const pages = ghJson(["api", "--paginate", "--slurp", `repos/${REPO}/pulls/${n}/files?per_page=100`]);
  return (pages as PrFile[][]).flat();
}

function requiredChecks(base: string): { names: string[] | null; source: string } {
  const r = run(["gh", "api", `repos/${REPO}/branches/${base}/protection/required_status_checks`]);
  if (r.code === 0) {
    const j = JSON.parse(r.out);
    const names = [...(j.contexts ?? []), ...(j.checks ?? []).map((c: any) => c.context)];
    if (names.length) return { names: [...new Set(names)], source: "branch protection" };
  }
  const rules = run(["gh", "api", `repos/${REPO}/rules/branches/${base}`]);
  if (rules.code === 0) {
    const names = (JSON.parse(rules.out) as any[])
      .filter((x) => x.type === "required_status_checks")
      .flatMap((x) => x.parameters.required_status_checks.map((c: any) => c.context));
    if (names.length) return { names, source: "rulesets" };
  }
  const cfg = landConfig();
  if (cfg.requiredChecks?.length) return { names: cfg.requiredChecks, source: "tools/verify/land.json" };
  return { names: null, source: "none: every check is required" };
}

function guards(): Blocker[] {
  const cfg = landConfig().guards ?? {};
  const out: Blocker[] = [];
  for (const wf of cfg.deployWorkflows ?? []) {
    const runs = ghJson([
      "run",
      "list",
      "--repo",
      REPO,
      "--workflow",
      wf,
      "--limit",
      "5",
      "--json",
      "status,conclusion,headBranch,event,createdAt,url",
    ]) as any[];
    const inflight = runs.find((r) => r.status !== "completed");
    if (inflight) out.push({ code: "deploy-in-flight", msg: `${wf} is running (${inflight.url})` });
    const last = runs.find((r) => r.status === "completed" && r.conclusion !== "cancelled" && r.conclusion !== "skipped");
    if (last && last.conclusion !== "success") out.push({ code: "last-deploy-failed", msg: `the last ${wf} run failed (${last.url})` });
  }
  if (cfg.landingHours) {
    const { tz, from, to } = cfg.landingHours;
    const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date()));
    if (hour < from || hour >= to) out.push({ code: "outside-landing-hours", msg: `${hour}:00 in ${tz}; landing hours are ${from}:00-${to}:00` });
  }
  return out;
}

export function check(n: number) {
  const cfg = landConfig();
  const pr = prView(n);
  const head = pr.headRefOid as string;
  const blockers: Blocker[] = [];
  const add = (code: string, msg: string) => blockers.push({ code, msg });
  if (pr.state !== "OPEN") add("not-open", `the PR is ${pr.state}`);
  if (pr.isDraft) add("draft", "the PR is a draft");

  const verdict = latestVerdict(pr.comments ?? []);
  if (!verdict) add("no-verdict", "no verifier verdict yet: run the verifier pass (see .agents/skills/verifier)");
  else if (!head.startsWith(verdict.sha)) add("stale-verdict", `the verdict is for ${verdict.sha.slice(0, 7)}, the head is ${head.slice(0, 7)}`);
  else if (verdict.verdict === "FAIL") add("verdict-fail", `the verifier said FAIL (${verdict.url})`);
  else if (verdict.verdict === "HUMAN") add("verdict-human", `the verifier asked for a human (${verdict.url})`);

  const checks = checksSummary(pr.statusCheckRollup ?? []);
  const req = requiredChecks(pr.baseRefName);
  const relevant = req.names ? checks.filter((c) => req.names!.includes(c.name)) : checks;
  for (const name of req.names ?? []) if (!checks.some((c) => c.name === name)) add("check-missing", `required check ${name} has not reported`);
  for (const c of relevant) {
    if (c.result === "failed") add("check-failed", `${c.name} failed (${c.url})`);
    if (c.result === "running") add("check-pending", `${c.name} is still running`);
  }
  if (!req.names) for (const c of checks) if (c.result === "failed" && !relevant.includes(c)) add("check-failed", `${c.name} failed`);

  const approvedOnHead = (pr.reviews ?? []).some((r: any) => r.state === "APPROVED" && r.commit?.oid === head && r.author?.login !== pr.author?.login);
  const changesRequested = (pr.reviews ?? []).some((r: any) => r.state === "CHANGES_REQUESTED" && r.commit?.oid === head);
  const verdictApproves = cfg.approval?.verdictCounts && verdict && head.startsWith(verdict.sha) && verdict.verdict.startsWith("PASS");
  if (changesRequested) add("changes-requested", "a review requests changes on the current head");
  if (!approvedOnHead && !verdictApproves) add("not-approved", "no approval on the current head");

  try {
    const t = threads(n);
    if (!t.complete) add("threads-unknown", `only ${t.nodes.length} of ${t.total} review threads could be read`);
    const open = t.nodes.filter((x: any) => !x.resolved).length;
    if (open) add("open-threads", `${open} unresolved review thread(s)`);
  } catch (e: any) {
    add("threads-unknown", `review threads could not be read: ${e.message}`);
  }

  if (pr.mergeStateStatus !== "CLEAN") add("not-clean", `merge state is ${pr.mergeStateStatus}${pr.mergeable === "CONFLICTING" ? " (conflicts)" : ""}`);

  const files = prFiles(n);
  const scan = scanFiles(files);
  const declared = recipesDeclaredRemoved(String(pr.body ?? ""));
  blockers.push(...scan.blockers.filter((b) => b.code !== "recipe-removed" || !declared.some((r) => b.msg.includes(`"${r}"`))));

  const visuals = visualProblems({ body: String(pr.body ?? ""), files: files.map((f) => f.filename), branch: pr.headRefName });
  for (const problem of visuals) add(problem.code, `${problem.msg} (${problem.hint})`);

  const skillAtBase =
    git(["cat-file", "-e", `origin/${pr.baseRefName}:.agents/skills/verify/SKILL.md`]).code === 0 || existsSync(join(ROOT, ".agents/skills/verify/SKILL.md"));
  if (!skillAtBase) add("no-verification-skill", "this repository has no verification skill");

  const g = guards();
  return {
    pr: n,
    title: pr.title,
    url: pr.url,
    head,
    mode: cfg.mode,
    category: scan.category,
    size: { additions: pr.additions, deletions: pr.deletions, files: files.length },
    requiredChecks: req,
    verdict,
    landable: blockers.length === 0,
    blockers: dedupe(blockers),
    guards: g,
    canMergeNow: blockers.length === 0 && g.length === 0,
  };
}

function ledger(entry: Record<string, unknown>) {
  appendFileSync(LEDGER(), `${JSON.stringify({ at: nowIso(), ...entry })}\n`);
}

export function readLedger(): any[] {
  if (!existsSync(LEDGER())) return [];
  return readFileSync(LEDGER(), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

const VERDICTS = ["PASS", "PASS+NOTES", "FAIL", "HUMAN"];

function postVerdict(n: number, a: Args): Result {
  const v = str(a, "verdict");
  if (!v || !VERDICTS.includes(v)) throw new Usage(`--verdict ${VERDICTS.join("|")}`);
  const notes = str(a, "notes", "")!;
  const pr = prView(n);
  const head = pr.headRefOid as string;
  const bundleDir = str(a, "bundle");
  let bundleNote = "";
  if (v.startsWith("PASS")) {
    if (!bundleDir) fail("pass-needs-bundle", "PASS needs --bundle <evidence dir> that verifies at the PR head");
    const b = loadBundle(bundleDir!);
    if (b.head !== head) fail("bundle-wrong-head", `the bundle is for ${b.head.slice(0, 7)}, the PR head is ${head.slice(0, 7)}`);
    const local = gitOut(["rev-parse", "HEAD"]);
    const checks = verifyBundle(bundleDir!, b, local);
    const bad = checks.filter((c) => !c.ok);
    if (bad.length)
      fail(
        "bundle-fails",
        `the evidence does not verify: ${bad.map((c) => `${c.rule}: ${c.msg}`).join("; ")}`,
        "give FAIL or HUMAN, or ask the author for the missing proof",
      );
    bundleNote = `\n\nEvidence: ${checks.length} rules pass for \`${head.slice(0, 7)}\` (${b.proofs.length} proofs).`;
  }
  if (!notes && v !== "PASS") throw new Usage(`${v} needs --notes explaining it`);
  const body = `<!-- land:verdict v=1 sha=${head} verdict=${v} -->\n**Verifier verdict: ${v}** for \`${head.slice(0, 7)}\`${bundleNote}${notes ? `\n\n${notes}` : ""}\n\n${AGENT_MARK}`;
  if (a.flags["dry-run"]) return { ok: true, dryRun: true, body };
  const url = gh(["pr", "comment", String(n), "--repo", REPO, "--body-file", "-"], body).trim();
  ledger({ kind: "verdict", pr: n, head, verdict: v });
  return { ok: true, url, verdict: v, head };
}

function merge(n: number, a: Args): Result {
  const cfg = landConfig();
  const c = check(n);
  const mode = a.flags["dry-run"] ? "shadow" : cfg.mode;
  const live: string[] = cfg.liveCategories ?? [];
  const liveForCategory = live.includes("*") || live.includes(c.category);
  const entry = {
    kind: "decision",
    pr: n,
    head: c.head,
    mode,
    category: c.category,
    landable: c.landable,
    blockers: c.blockers.map((b) => b.code),
    guards: c.guards.map((g) => g.code),
    size: c.size,
  };
  if (mode === "off") return { ok: true, ...c, action: "none (mode off)" };
  if (mode === "shadow" || (mode === "live" && !liveForCategory)) {
    ledger({ ...entry, action: c.landable ? "would-land" : "would-not-land", why: mode === "live" ? `category ${c.category} is not live` : "shadow mode" });
    return { ok: true, ...c, action: c.landable ? "would land (shadow: nothing merged)" : "would not land" };
  }
  if (!c.landable) {
    ledger({ ...entry, action: "blocked" });
    return { ok: false, ...c, action: "blocked", problems: c.blockers.map((b) => ({ code: b.code, msg: b.msg })) };
  }
  if (c.guards.length) {
    ledger({ ...entry, action: "waiting" });
    return { ok: true, ...c, action: "waiting on guards" };
  }
  const r = run(["gh", "api", "-X", "PUT", `repos/${REPO}/pulls/${n}/merge`, "-f", "merge_method=squash", "-f", `sha=${c.head}`]);
  if (r.code !== 0) {
    ledger({ ...entry, action: "merge-failed", error: r.err.slice(0, 300) });
    fail("merge-failed", `merge failed: ${r.err.trim().slice(0, 300)}`);
  }
  ledger({ ...entry, action: "merged", mergeSha: JSON.parse(r.out).sha });
  return { ok: true, ...c, action: "merged", merge: JSON.parse(r.out) };
}

export function regressedJobs(jobs: { name: string; conclusion: string | null }[]): string[] {
  return jobs.filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out").map((j) => j.name);
}

export function regressionAfterRetry(attempt: number, regressed: string[]): boolean {
  return attempt > 1 && regressed.length > 0;
}

function failurePicture(n: number, runId: number): string {
  const yv = join(ROOT, "tools", "verify", "yv");
  const image = join(ensureDir(join(ROOT, ".verify", "term")), `regression-${n}.png`);
  const drawn = run([yv, "term", "--cmd", `gh run view ${runId} --repo ${REPO}`, "--out", image]);
  const pushed = drawn.code === 0 ? run([yv, "assets", "push", image, "--label", `revert-${n}`]) : drawn;
  return pushed.code === 0 ? JSON.parse(pushed.out).markdown.join("\n") : "";
}

async function watch(n: number, a: Args): Promise<Result> {
  const cfg = landConfig();
  const pr = prView(n);
  if (pr.state !== "MERGED") fail("not-merged", `#${n} is ${pr.state}`);
  const sha = pr.mergeCommit?.oid;
  const runs = (ghJson(["api", `repos/${REPO}/actions/runs?head_sha=${sha}&per_page=50`]).workflow_runs ?? []) as any[];
  const watched = runs.filter((r) => (cfg.guards?.watchWorkflows ?? []).includes(r.name));
  const bad = watched.filter((r) => r.status === "completed" && !["success", "skipped", "neutral", "cancelled"].includes(r.conclusion));
  const failed = bad.filter((r) =>
    regressionAfterRetry(r.run_attempt ?? 1, regressedJobs(ghJson(["api", `repos/${REPO}/actions/runs/${r.id}/jobs?per_page=100`]).jobs ?? [])),
  );
  const rerun = bad.filter((r) => !failed.includes(r));
  if (!a.flags["dry-run"]) for (const r of rerun) run(["gh", "run", "rerun", String(r.id), "--failed", "--repo", REPO]);
  const pending = [...watched.filter((r) => r.status !== "completed"), ...rerun];
  const summary = watched.map((r) => ({ name: r.name, status: r.status, conclusion: r.conclusion, url: r.html_url, rerun: rerun.includes(r) || undefined }));
  if (!failed.length) {
    ledger({ kind: "watch", pr: n, sha, result: pending.length ? "pending" : "green", rerun: rerun.map((r) => r.name) });
    return { ok: true, pr: n, sha, result: pending.length ? "pending" : "green", runs: summary };
  }
  let revert: string | null = null;
  if (!a.flags["dry-run"]) {
    const branch = `revert/pr-${n}`;
    const wt = join(ROOT, ".verify", `revert-${n}`);
    run(["git", "fetch", "-q", "origin", "main"]);
    const add = run(["git", "worktree", "add", "-B", branch, wt, "origin/main"]);
    if (add.code === 0) {
      const rv = run(["git", "-C", wt, "revert", "--no-edit", sha]);
      if (rv.code === 0 && run(["git", "-C", wt, "push", "-q", "-u", "origin", branch]).code === 0) {
        const picture = failurePicture(n, failed[0].id);
        revert = gh(
          ["pr", "create", "--repo", REPO, "--head", branch, "--base", "main", "--title", `Revert "${pr.title}" (#${n})`, "--body-file", "-"],
          `Reverts #${n}: ${failed.map((f) => `${f.name} failed on the merge commit (${f.html_url})`).join("; ")}.\n\nOpened by \`tools/verify/yv land watch\`. A revert never lands through the gate: a human merges it.\n\n${picture}\n\n${AGENT_MARK}`,
        ).trim();
      }
      run(["git", "worktree", "remove", "--force", wt]);
    }
    await notify(
      `#${n} regressed after merge: ${failed.map((f) => f.name).join(", ")} failed. ${revert ? `Revert PR: ${revert}` : "Revert PR could not be opened."}`,
      { title: "Crew: regression after merge", priority: 4 },
    );
  }
  ledger({ kind: "watch", pr: n, sha, result: "regression", failed: failed.map((f) => f.name), revert });
  return {
    ok: false,
    pr: n,
    sha,
    result: "regression",
    runs: summary,
    revert,
    problems: failed.map((f) => ({ code: "regression", msg: `${f.name} failed on the merge commit`, hint: f.html_url })),
  };
}

function review(a: Args): Result {
  const days = Number(str(a, "days", "7"));
  const since = Date.now() - days * 86400000;
  const decisions = readLedger().filter((e) => e.kind === "decision" && Date.parse(e.at) >= since);
  const last = new Map<number, any>();
  for (const d of decisions) last.set(d.pr, d);
  const rows = [...last.values()].map((d) => {
    const pr = prView(d.pr);
    const headMoved = pr.headRefOid !== d.head;
    const reverted =
      (ghJson(["pr", "list", "--repo", REPO, "--state", "all", "--search", `Revert in:title "#${d.pr}"`, "--json", "number,state"]) as any[]).length > 0;
    const human =
      pr.state === "MERGED"
        ? headMoved
          ? "merged-after-changes"
          : reverted
            ? "merged-then-reverted"
            : "merged-as-is"
        : pr.state === "CLOSED"
          ? "closed"
          : "open";
    const gateLands = d.action === "would-land" || d.action === "merged";
    const falseAccept = gateLands && ["closed", "merged-after-changes", "merged-then-reverted"].includes(human);
    const falseReject = !gateLands && human === "merged-as-is";
    return { pr: d.pr, category: d.category, gate: d.action, blockers: d.blockers, human, agree: !falseAccept && !falseReject, falseAccept, falseReject };
  });
  const byCategory: Record<string, { prs: number; falseAccepts: number; falseRejects: number }> = {};
  for (const r of rows) {
    const c = (byCategory[r.category] ??= { prs: 0, falseAccepts: 0, falseRejects: 0 });
    c.prs++;
    if (r.falseAccept) c.falseAccepts++;
    if (r.falseReject) c.falseRejects++;
  }
  const goLive = Object.entries(byCategory)
    .filter(([, c]) => c.falseAccepts === 0 && c.prs >= 3)
    .map(([k]) => k);
  return {
    ok: true,
    days,
    rows,
    byCategory,
    candidatesForLive: goLive,
    hint: "one false accept in a category means no-go for that category; go live per category in tools/verify/land.json (liveCategories) only with a human's yes",
  };
}

function requireMainGate() {
  git(["fetch", "-q", "origin", "main"]);
  const same = git(["diff", "--quiet", "origin/main", "--", "tools/verify/src", "tools/verify/land.json"]).code === 0;
  if (!same)
    fail(
      "gate-not-main",
      "this checkout's gate code or tools/verify/land.json differs from origin/main",
      "run the gate from main: `git checkout --detach origin/main` here (after the verdict), or use ~/.local/share/switchyard-loops/crew/tools/verify/yv",
    );
}

export async function land(a: Args): Promise<Result> {
  const [sub, num] = a.pos;
  if (["check", "merge", "watch"].includes(sub) && !process.env.YV_GATE_ANY_CHECKOUT) requireMainGate();
  switch (sub) {
    case "check": {
      const c = check(prNumber(num));
      ledger({ kind: "check", pr: c.pr, head: c.head, landable: c.landable, category: c.category, blockers: c.blockers.map((b) => b.code) });
      return { ok: true, ...c };
    }
    case "verdict":
      return postVerdict(prNumber(num), a);
    case "merge":
      return merge(prNumber(num), a);
    case "watch":
      return watch(prNumber(num), a);
    case "ledger": {
      const pr = num ? prNumber(num) : null;
      const entries = readLedger().filter((e) => pr === null || e.pr === pr);
      return { ok: true, file: LEDGER(), entries: entries.slice(-Number(str(a, "limit", "100"))) };
    }
    case "review":
      return review(a);
    default:
      throw new Usage("land check|verdict|merge|watch|ledger|review <pr>");
  }
}
