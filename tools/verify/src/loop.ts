import { existsSync, mkdirSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { cpus, homedir, loadavg } from "node:os";
import { join } from "node:path";
import { type Args, matches, nowIso, REPO, readJson, run, SHARED, sleep, str, VERIFY } from "./common";
import { loadIso } from "./iso";
import { fail, type Result, Usage } from "./out";

const KINDS = ["patrol", "maintain", "review", "verify", "babysit"] as const;
type Kind = (typeof KINDS)[number];
const SCHEDULED = ["patrol", "maintain", "review"] as const;
const PER_PR = ["verify", "babysit"] as const;
const perPr = (kind: string) => (PER_PR as readonly string[]).includes(kind);
const TITLE = (kind: string) => `Loop ${kind}`;
const PAUSED = () => join(SHARED, "loops", "paused");
const OLD_YARDD = /unknown variant `manual`/;
const OLD_WINDOW = /unknown field [`'"]?window|does not support active windows/i;

const expand = (p: string) => p.replace(/^~(?=\/|$)/, homedir());

export function loopsConfig(): any {
  return readJson(join(VERIFY, "loops.json"));
}

interface Live {
  send(m: object): void;
  log: any[];
  close(): void;
}

async function live(url: string): Promise<{ ws: Live; snap: any }> {
  const log: any[] = [];
  const sock = new WebSocket(url);
  sock.onmessage = (e) => log.push(JSON.parse(String(e.data)));
  await new Promise<void>((res, rej) => {
    sock.onopen = () => res();
    sock.onerror = () => rej(new Error(`cannot reach the live yardd at ${url}`));
  }).catch((e) => fail("yardd-down", e.message, "systemctl --user status yardd"));
  const end = Date.now() + 10000;
  while (!log.find((m) => m.op === "snapshot")) {
    if (Date.now() > end) fail("no-snapshot", "the live yardd sent no snapshot");
    await sleep(25);
  }
  await sleep(500);
  return { ws: { send: (m) => sock.send(JSON.stringify(m)), log, close: () => sock.close() }, snap: log.find((m) => m.op === "snapshot") };
}

function sessionsOf(ws: Live): any[] {
  const out: Record<string, any> = {};
  for (const m of ws.log) {
    if (m.op === "snapshot") for (const s of m.sessions ?? []) out[s.id] = s;
    if (m.op === "session" && m.session) out[m.session.id] = m.session;
  }
  return Object.values(out).filter((s) => s.host === "local" || !s.host);
}

function usageOf(ws: Live): any {
  let u: any = {};
  for (const m of ws.log) if (m.op === "snapshot" || m.op === "usage") u = { ...u, ...(m.usage ?? {}) };
  return u;
}

function skipReason(kind: Kind, engine: string, sessions: any[], usage: any, cfg: any, force: boolean, paused = PAUSED()): string | null {
  if (existsSync(paused)) return `loops are paused (${paused}); tools/verify/yv loop resume`;
  if (force) return null;
  const busy = sessions.find(
    (s) => s.title.startsWith(TITLE(kind)) && ["running", "needs_approval", "queued"].includes(s.status) && Date.now() - s.createdAt < 3 * 3600_000,
  );
  if (busy && kind !== "verify" && kind !== "babysit") return `a ${kind} run is still going: "${busy.title}" (${busy.status})`;
  if (kind === "verify" || kind === "babysit") return null;
  const per = loadavg()[0] / cpus().length;
  if (per > cfg.budget.maxLoadPerCore) return `machine busy: load ${loadavg()[0].toFixed(1)} on ${cpus().length} cores`;
  const b = cfg.budget[engine] ?? {};
  if (engine === "codex") {
    const p = usage.codex?.primary?.usedPercent;
    const s = usage.codex?.secondary?.usedPercent;
    if (p !== undefined && p > b.primaryMax) return `Codex 5-hour usage ${p}% is above ${b.primaryMax}%`;
    if (s !== undefined && s > b.secondaryMax) return `Codex weekly usage ${s}% is above ${b.secondaryMax}%`;
  }
  if (engine === "claude") {
    const reset = usage.claude?.resetsAt;
    const f = reset && Date.now() / 1000 > reset ? null : usage.claude?.fiveHour;
    const w = usage.claude?.sevenDay;
    if (f != null && f * 100 > b.fiveHourMax) return `Claude 5-hour usage ${(f * 100).toFixed(0)}% is above ${b.fiveHourMax}%`;
    if (w != null && w * 100 > b.sevenDayMax) return `Claude weekly usage ${(w * 100).toFixed(0)}% is above ${b.sevenDayMax}%`;
  }
  return null;
}

function unattended(started: string, budget: string): string {
  return `${started} It runs unattended in its own worktree, branched from origin/main, with full access. Nobody is watching live: never wait for an answer in this session; questions for the owner go to the PR thread or \`tools/verify/yv notify\`.\n\n${budget} Read the clock with \`date -u\`; never estimate times.`;
}

function prompt(kind: Kind, l: any, start: Date, pr: number | null, asRun = false): string {
  const t = start.toISOString().slice(0, 16).replace("T", " ");
  const end = new Date(start.getTime() + l.minutes * 60000).toISOString().slice(11, 16);
  const head = `${TITLE(kind)}${pr ? ` #${pr}` : ""} ${t} UTC`;
  const by = `\`tools/verify/yv loop run ${kind}${pr ? ` --pr ${pr}` : ""}\``;
  const started = asRun ? `This session is a run of the Crew automation "${TITLE(kind)}", started by ${by}.` : `This session was started by ${by}.`;
  const common = unattended(started, `Your budget ends at ${end} UTC (${l.minutes} minutes).`);
  switch (kind) {
    case "verify":
      return `${head}\n\nYou are an independent verifier. You know only this pull request: https://github.com/${REPO}/pull/${pr}\n\nRead and follow .agents/skills/verifier/SKILL.md exactly. Do not read other sessions, other worktrees or the author's notes.\n\n${common}`;
    case "babysit":
      return `${head}\n\nBabysit https://github.com/${REPO}/pull/${pr} to ready. Read and follow .agents/skills/babysit/SKILL.md.\n\n${common}`;
    default:
      return `${head}\n\n${task(l)}\n\n${common}`;
  }
}

const task = (l: any) => `Read and follow ${l.skill} exactly. Also read AGENTS.md and .agents/skills/verify/SKILL.md before you start.`;

function automationPrompt(kind: Kind, l: any): string {
  const started = `This session is a run of the Crew automation "${TITLE(kind)}" (schedule and settings: tools/verify/loops.json, installed by \`tools/verify/yv loop automations --apply\`).`;
  const budget = `Your budget is ${l.minutes} minutes from the start of this run: run \`date -u\` first and note the start time and the end time (start plus ${l.minutes} minutes).`;
  return `${task(l)}\n\n${unattended(started, budget)}`;
}

function manualPrompt(kind: Kind): string {
  return `This automation is started per pull request by \`tools/verify/yv loop run ${kind} --pr N\`, which gives each run its own prompt. This run was started without one (Run now on the Automations page), so there is no pull request to work on: say so in one line and stop.`;
}

function automationSpec(kind: Kind, cfg: any, checkout: string, model: string, l: any = cfg.loops[kind]): Record<string, unknown> {
  if (perPr(kind)) {
    return {
      name: TITLE(kind),
      prompt: manualPrompt(kind),
      cwd: checkout,
      engine: l.engine,
      model,
      effort: l.effort,
      permission: "full",
      base: "main",
      schedule: { kind: "manual" },
      window: null,
      skipWhileRunning: false,
      maxFiveHour: null,
      maxWeek: null,
    };
  }
  if (!l?.schedule) fail("no-schedule", `tools/verify/loops.json gives the ${kind} loop no schedule`);
  const b = cfg.budget[l.engine] ?? {};
  const [five, week] = l.engine === "codex" ? [b.primaryMax, b.secondaryMax] : [b.fiveHourMax, b.sevenDayMax];
  return {
    name: TITLE(kind),
    prompt: automationPrompt(kind, l),
    cwd: checkout,
    engine: l.engine,
    model,
    effort: l.effort,
    permission: "full",
    base: "main",
    schedule: l.schedule,
    window: l.window ?? null,
    skipWhileRunning: true,
    maxFiveHour: five ?? null,
    maxWeek: week ?? null,
  };
}

function changed(want: Record<string, unknown>, have: any): string[] {
  const canon = (v: unknown): string =>
    v && typeof v === "object" && !Array.isArray(v)
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${k}:${canon((v as any)[k])}`)
          .join(",")}}`
      : JSON.stringify(v ?? null);
  return Object.keys(want).filter((k) => canon(want[k]) !== canon(have?.[k]));
}

type Request = (msg: { op: string; [k: string]: unknown }, want: string, ms?: number) => Promise<any>;

function requester(ws: Live, url: string): Request {
  return async (msg, want, ms = 15000) => {
    const ref = `yv-${Math.random().toString(36).slice(2)}`;
    const from = ws.log.length;
    ws.send({ ...msg, ref });
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const m = ws.log.slice(from).find((x) => x.ref === ref && (x.op === want || x.op === "error"));
      if (m) return m;
      await sleep(50);
    }
    return fail("timeout", `the yardd at ${url} did not answer ${msg.op} within ${ms / 1000} s`);
  };
}

function planFor(list: any[], spec: Record<string, unknown>): { have: any; action: "create" | "update" | "unchanged"; changes: string[] } {
  const same = list.filter((x) => x.name === spec.name);
  if (same.length > 1)
    fail(
      "duplicate-automations",
      `${same.length} automations are named "${spec.name}": ${same.map((x) => x.id).join(", ")}`,
      "delete the extras on the Automations page",
    );
  const have = same[0];
  const changes = have ? changed(spec, have) : [];
  return { have, changes, action: !have ? "create" : changes.length ? "update" : "unchanged" };
}

async function ensure(
  request: Request,
  list: any[],
  spec: Record<string, unknown>,
): Promise<{ automation: any; action: string; changes: string[]; refused?: string }> {
  const p = planFor(list, spec);
  if (p.action === "unchanged") return { automation: p.have, action: "unchanged", changes: [] };
  const automation = p.have ? { id: p.have.id, ...spec } : { ...spec, enabled: true };
  const r = await request({ op: "automation.save", automation }, "automation.saved");
  if (r.op === "error") return { automation: p.have ?? null, action: "refused", changes: p.changes, refused: String(r.message) };
  if (spec.window && changed({ window: spec.window }, r.automation).length) {
    return {
      automation: r.automation,
      action: "refused",
      changes: p.changes,
      refused: "yardd does not support active windows (automation.save discarded window)",
    };
  }
  return { automation: r.automation, action: p.have ? "updated" : "created", changes: p.changes };
}

function tidy(ws: Live, sessions: any[], keep: number): { archived: string[]; pruned: string[] } {
  const archived: string[] = [];
  const pruned: string[] = [];
  for (const kind of KINDS) {
    const done = sessions.filter((s) => s.title.startsWith(TITLE(kind)) && s.status === "idle" && !s.pinned).sort((a, b) => b.createdAt - a.createdAt);
    for (const s of done.slice(keep)) {
      if (!s.archived) {
        ws.send({ op: "session.update", sessionId: s.id, archived: true });
        archived.push(s.title);
      }
    }
    for (const s of done) {
      const idleFor = Date.now() - (s.updatedAt ?? s.createdAt);
      const target = join(s.cwd ?? "", "target");
      if (idleFor > 2 * 3600_000 && s.cwd?.includes("/wt/") && existsSync(join(target, "CACHEDIR.TAG"))) {
        rmSync(target, { recursive: true, force: true });
        pruned.push(target);
      }
    }
  }
  return { archived, pruned };
}

async function runLoop(a: Args): Promise<Result> {
  const kind = a.pos[1] as Kind;
  if (!KINDS.includes(kind)) throw new Usage(`loop run ${KINDS.join("|")} [--pr N]`);
  const pr = str(a, "pr") ? Number(str(a, "pr")) : null;
  if (perPr(kind) && !(pr && Number.isInteger(pr) && pr > 0)) throw new Usage(`loop run ${kind} needs --pr N`);
  const cfg = loopsConfig();
  const l = { ...cfg.loops[kind] };
  for (const k of ["engine", "model", "effort"]) if (str(a, k)) l[k] = str(a, k);
  const checkout = expand(str(a, "checkout") ?? cfg.checkout);
  if (!existsSync(join(checkout, ".git"))) fail("no-checkout", `${checkout} is not a checkout`, "tools/verify/loops/install.sh sets it up");
  const isoName = str(a, "iso");
  const iso = isoName ? loadIso(isoName) : null;
  const url = iso ? `ws://127.0.0.1:${iso.port}/ws` : cfg.yardUrl;
  const stateDir = iso ? join(iso.root, "loops") : join(SHARED, "loops");
  const record = (entry: object) => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, `${kind}.last.json`), JSON.stringify({ at: nowIso(), ...entry }, null, 2));
  };

  const { ws, snap } = await live(url);
  try {
    const sessions = sessionsOf(ws);
    const usage = usageOf(ws);
    const tidied = a.flags["dry-run"] ? { archived: [], pruned: [] } : tidy(ws, sessions, cfg.keepFinishedSessions ?? 0);
    let engines: any = null;
    {
      const from = ws.log.length;
      ws.send({ op: "engines.status" });
      const end = Date.now() + 15000;
      while (!engines && Date.now() < end) {
        engines = ws.log.slice(from).find((m) => m.op === "engines")?.engines ?? null;
        await sleep(100);
      }
    }
    let fellBack: string | null = null;
    if (engines && engines[l.engine]?.loggedIn === false && !str(a, "engine")) {
      const fb = cfg.fallback;
      if (fb && engines[fb.engine]?.loggedIn) {
        fellBack = `${l.engine} is logged out on this host; using ${fb.engine}`;
        l.engine = fb.engine;
        l.model = fb.model ?? "default";
        l.effort = fb.effort ?? l.effort;
      } else {
        const why = `${l.engine} is logged out on this host${fb ? ` and the fallback ${fb.engine} is not logged in either` : ""}; log in from Crew's Hosts page`;
        record({ failed: why });
        fail("engine-logged-out", why, "Hosts → Log in, or `codex login --device-auth` on the server");
      }
    }
    const budget = fellBack ? { ...cfg, budget: { ...cfg.budget, [l.engine]: cfg.fallback.budget ?? cfg.budget[l.engine] } } : cfg;
    let why = skipReason(kind, l.engine, sessions, usage, budget, !!a.flags.force, iso ? join(stateDir, "paused") : PAUSED());
    const models = snap.models?.[l.engine] ?? [];
    const model = l.model === "default" ? (models.find((m: any) => m.isDefault) ?? models[0])?.id : l.model;
    if (!why && !model) fail("no-model", `the yardd at ${url} lists no ${l.engine} models`);
    const request = requester(ws, url);

    let auto: { id: string | null; action: string; changes: string[] } | null = null;
    let oldYardd: string | null = null;
    if (perPr(kind) && !why) {
      const spec = automationSpec(kind, cfg, checkout, model, l);
      const list: any[] = (await request({ op: "automation.list" }, "automations")).automations ?? [];
      const plan = planFor(list, spec);
      if (plan.have && plan.have.enabled === false) why = `the ${TITLE(kind)} automation is switched off on the Automations page`;
      else if (a.flags["dry-run"]) auto = { id: plan.have?.id ?? null, action: plan.action, changes: plan.changes };
      else {
        const e = await ensure(request, list, spec);
        if (e.refused && OLD_YARDD.test(e.refused)) {
          oldYardd = `the yardd at ${url} predates manual automations (automation.save: ${e.refused}); started an ordinary session, which shows in the sidebar. Update yardd, then run tools/verify/yv loop automations --apply`;
        } else if (e.refused) {
          fail("automation-error", `automation.save: ${e.refused}`);
        } else auto = { id: e.automation.id, action: e.action, changes: e.changes };
      }
    }
    if (why) {
      record({ skipped: why, fellBack });
      return { ok: true, skipped: why, fellBack, tidied };
    }

    const start = new Date();
    const text = prompt(kind, l, start, pr, !!auto);
    if (auto) {
      const msg = { op: "automation.run", id: auto.id, force: true, prompt: text, title: `#${pr}` };
      if (a.flags["dry-run"])
        return {
          ok: true,
          dryRun: true,
          url,
          automation: { name: TITLE(kind), id: auto.id, action: auto.action, changes: auto.changes },
          would: msg,
          fellBack,
          usage,
          tidied,
        };
      const r = await request(msg as { op: string }, "automation.ran", 120000);
      if (r.op === "error") fail("run-failed", `automation.run: ${r.message}`);
      if (r.outcome !== "started") fail("run-failed", `${TITLE(kind)} did not start: ${r.outcome}${r.reason ? `: ${r.reason}` : ""}`);
      record({ started: r.sessionId, via: "automation", automation: auto.id, model, effort: l.effort, engine: l.engine, pr, fellBack });
      return {
        ok: true,
        started: { sessionId: r.sessionId, kind, engine: l.engine, model, effort: l.effort, pr, automation: auto.id },
        via: "automation",
        fellBack,
        tidied,
      };
    }

    const create = {
      op: "session.create",
      engine: l.engine,
      model,
      effort: l.effort,
      cwd: checkout,
      worktree: true,
      base: "origin/main",
      permission: "full",
      text,
    };
    if (a.flags["dry-run"]) return { ok: true, dryRun: true, url, would: create, fellBack, usage, tidied };
    const from = ws.log.length;
    ws.send(create);
    const end = Date.now() + 60000;
    let reply: any = null;
    while (!reply && Date.now() < end) {
      reply = ws.log.slice(from).find((m) => m.op === "created" || (m.op === "error" && m.for === "session.create"));
      await sleep(50);
    }
    if (!reply) fail("timeout", `the yardd at ${url} did not answer session.create within 60 s`);
    if (reply.op === "error") fail("create-failed", reply.message);
    await sleep(300);
    record({ started: reply.sessionId, via: "session", model, effort: l.effort, engine: l.engine, pr, fellBack, ...(oldYardd ? { oldYardd } : {}) });
    return {
      ok: true,
      started: { sessionId: reply.sessionId, kind, engine: l.engine, model, effort: l.effort, pr },
      via: "session",
      ...(oldYardd ? { oldYardd } : {}),
      fellBack,
      tidied,
    };
  } finally {
    ws.close();
  }
}

const TIMER = (kind: string) => `crew-loop-${kind}.timer`;

function timerState(kind: string): { timer: string; enabled: string; active: string } {
  const q = (verb: string) => run(["systemctl", "--user", verb, TIMER(kind)]).out.trim() || "unknown";
  return { timer: TIMER(kind), enabled: q("is-enabled"), active: q("is-active") };
}

async function installAutomations(a: Args): Promise<Result> {
  const cfg = loopsConfig();
  const iso = str(a, "iso");
  const url = iso ? `ws://127.0.0.1:${loadIso(iso).port}/ws` : cfg.yardUrl;
  const checkout = expand(str(a, "checkout") ?? cfg.checkout);
  if (!existsSync(join(checkout, ".git"))) fail("no-checkout", `${checkout} is not a checkout`, "tools/verify/loops/install.sh sets it up");
  const { ws, snap } = await live(url);
  try {
    const request = requester(ws, url);
    const list: any[] = (await request({ op: "automation.list" }, "automations")).automations ?? [];
    const plan = [...SCHEDULED, ...PER_PR].map((kind) => {
      const l = cfg.loops[kind];
      const models = snap.models?.[l.engine] ?? [];
      const model = l.model === "default" ? (models.find((m: any) => m.isDefault) ?? models[0])?.id : l.model;
      if (!model) fail("no-model", `the yardd lists no ${l.engine} models`);
      const spec = automationSpec(kind, cfg, checkout, model);
      return { kind, spec, ...planFor(list, spec) };
    });
    const show = (x: any) => ({
      id: x.id,
      name: x.name,
      enabled: x.enabled,
      schedule: x.schedule,
      window: x.window ?? null,
      nextRun: x.nextRun ? new Date(x.nextRun).toISOString() : null,
      lastRun: x.lastRun ?? null,
    });
    const touchTimers = !iso;
    if (!a.flags.apply) {
      return {
        ok: true,
        dryRun: true,
        url,
        plan: plan.map((p) => ({ kind: p.kind, action: p.action, id: p.have?.id ?? null, changes: p.changes })),
        timers: touchTimers ? SCHEDULED.map(timerState) : "left alone (--iso)",
        hint: "add --apply to save them",
      };
    }
    const saved: any[] = [];
    for (const p of plan) {
      const e = await ensure(request, list, p.spec);
      if (e.refused && perPr(p.kind) && OLD_YARDD.test(e.refused)) {
        saved.push({
          name: p.spec.name,
          action: "needs-newer-yardd",
          error: e.refused,
          hint: "update yardd, then rerun tools/verify/yv loop automations --apply",
        });
        continue;
      }
      if (e.refused && p.spec.window && OLD_WINDOW.test(e.refused)) {
        fail("old-yardd", `automation.save ${p.spec.name}: ${e.refused}`, "Update yardd, then rerun tools/verify/yv loop automations --apply", {
          oldYardd: true,
          automations: saved,
        });
      }
      if (e.refused) fail("automation-error", `automation.save ${p.spec.name}: ${e.refused}`, undefined, { automations: saved });
      saved.push({ ...show(e.automation), action: e.action, ...(e.changes.length ? { changes: e.changes } : {}) });
    }
    const timers = touchTimers
      ? SCHEDULED.map((kind) => {
          const before = timerState(kind);
          if (before.enabled === "not-found") return before;
          const off = run(["systemctl", "--user", "disable", "--now", TIMER(kind)]);
          return { ...timerState(kind), was: before.enabled, ...(off.code ? { error: (off.err || off.out).trim() } : {}) };
        })
      : "left alone (--iso)";
    const stuck = Array.isArray(timers) ? timers.filter((t: any) => t.error) : [];
    if (stuck.length)
      fail("timers", `could not turn off ${stuck.map((t: any) => t.timer).join(", ")}`, "systemctl --user disable --now <timer>", {
        automations: saved,
        timers,
      });
    return { ok: true, url, automations: saved, timers };
  } finally {
    ws.close();
  }
}

async function status(): Promise<Result> {
  const cfg = loopsConfig();
  const { ws, snap } = await live(cfg.yardUrl);
  try {
    const sessions = sessionsOf(ws)
      .filter((s) => s.title.startsWith("Loop "))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({ id: s.id, title: s.title, status: s.status, archived: !!s.archived, branch: s.branch, cwd: s.cwd }));
    const dir = join(SHARED, "loops");
    const last = existsSync(dir)
      ? Object.fromEntries(
          readdirSync(dir)
            .filter((f) => f.endsWith(".last.json"))
            .map((f) => [f.replace(".last.json", ""), readJson(join(dir, f))]),
        )
      : {};
    const names: string[] = KINDS.map(TITLE);
    const automations = (snap.automations ?? [])
      .filter((x: any) => names.includes(x.name))
      .map((x: any) => ({
        id: x.id,
        name: x.name,
        enabled: x.enabled,
        nextRun: x.nextRun ? new Date(x.nextRun).toISOString() : null,
        lastRun: x.lastRun ?? null,
      }));
    return { ok: true, paused: existsSync(PAUSED()), usage: usageOf(ws), automations, sessions, last };
  } finally {
    ws.close();
  }
}

async function logOf(a: Args): Promise<Result> {
  const sid = a.pos[1];
  if (!sid) throw new Usage("loop log <sessionId> [--last n]");
  const cfg = loopsConfig();
  const { ws } = await live(cfg.yardUrl);
  try {
    const s = sessionsOf(ws).find((x) => x.id === sid);
    if (!s?.title.startsWith("Loop ")) fail("not-a-loop", `${sid} is not a loop session`);
    const from = ws.log.length;
    ws.send({ op: "session.open", sessionId: sid });
    const end = Date.now() + 10000;
    let h: any = null;
    while (!h && Date.now() < end) {
      h = ws.log.slice(from).find((m) => m.op === "history" && m.sessionId === sid);
      await sleep(50);
    }
    if (!h) fail("timeout", "no history");
    const lines = (h.events as any[])
      .map((e) => {
        if (e.type === "assistant_message") return { t: "say", text: String(e.text).slice(0, 1500) };
        if (e.type === "tool_started") return { t: "tool", text: String(e.title ?? e.detail ?? "").slice(0, 300) };
        if (e.type === "error") return { t: "error", text: String(e.message ?? e.text).slice(0, 500) };
        if (e.type === "turn_completed") return { t: "turn", text: e.status };
        return null;
      })
      .filter(Boolean);
    return { ok: true, session: { id: s.id, title: s.title, status: s.status, branch: s.branch }, events: lines.slice(-Number(str(a, "last", "30"))) };
  } finally {
    ws.close();
  }
}

async function tidyNow(): Promise<Result> {
  const cfg = loopsConfig();
  const { ws } = await live(cfg.yardUrl);
  try {
    const t = tidy(ws, sessionsOf(ws), cfg.keepFinishedSessions ?? 0);
    await sleep(500);
    return { ok: true, ...t };
  } finally {
    ws.close();
  }
}

export async function loop(a: Args): Promise<Result> {
  const sub = a.pos[0];
  if (sub === "tidy") return tidyNow();
  if (sub === "log") return logOf(a);
  if (sub === "run") return runLoop(a);
  if (sub === "status") return status();
  if (sub === "automations") return installAutomations(a);
  if (sub === "pause") {
    mkdirSync(join(SHARED, "loops"), { recursive: true });
    writeFileSync(PAUSED(), nowIso());
    return { ok: true, paused: true };
  }
  if (sub === "resume") {
    if (existsSync(PAUSED())) unlinkSync(PAUSED());
    return { ok: true, paused: false };
  }
  throw new Usage(
    "loop run <kind> [--pr N] [--engine e --model m --effort x] [--dry-run] [--force] [--iso n] [--checkout dir] | loop automations [--apply] [--iso n] [--checkout dir] | loop status | loop log <sessionId> [--last n] | loop tidy | loop pause | loop resume",
  );
}

export const _test = { skipReason, prompt, automationPrompt, automationSpec, manualPrompt, changed, planFor, ensure, OLD_YARDD, OLD_WINDOW, matches, statSync };
