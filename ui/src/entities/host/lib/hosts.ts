import { ENGINE_LABEL, ENGINES } from "@/entities/engine/@x/host";
import type { AccountEntry, Engine, EngineState, EngineStates, Host, SessionMeta } from "@/shared/api";
import { duration } from "@/shared/lib";

export const size = (bytes: number) =>
  bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(bytes > 100 * 1024 ** 3 ? 0 : 1)} GB`;

export function queueWait(session: SessionMeta, now = Date.now()) {
  if (session.status !== "queued") return null;
  const wait = Math.max(0, now - session.createdAt);
  return { text: `Waiting ${duration(wait)}`, stuck: wait >= 5 * 60_000 };
}

export interface SessionGlance {
  text: string;
  queued: number;
}

export function sessionGlance(host: Host, sessions: Record<string, SessionMeta>): SessionGlance {
  const rows = (host.sessions ?? []).filter((u) => sessions[u.id]);
  const queued = Object.values(sessions).filter((s) => s.status === "queued").length;
  if (rows.length === 0) return { text: queued ? "Nothing running" : "No session is running anything", queued };
  const cores = rows.reduce((n, u) => n + u.cpuCores, 0);
  const mem = rows.reduce((n, u) => n + u.memBytes, 0);
  return { text: `${rows.length} ${rows.length === 1 ? "session" : "sessions"}, ${cores.toFixed(1)} cores, ${size(mem)}`, queued };
}

export interface EngineGlance {
  engine: Engine;
  label: string;
  tone: "ok" | "warn" | "off";
  note: string | null;
  title: string;
}

export function engineGlance(engines: EngineStates, accounts: AccountEntry[]): EngineGlance[] {
  const out: EngineGlance[] = [];
  for (const engine of ENGINES) {
    const st = engines[engine];
    if (!st) continue;
    const label = ENGINE_LABEL[engine];
    if (!st.installed) {
      out.push({ engine, label, tone: "off", note: null, title: `${label}: not installed` });
      continue;
    }
    const added = accounts.filter((a) => a.engine === engine);
    const loggedOut = added.filter((a) => engines.accounts?.[a.id]?.loggedIn === false).length;
    const note =
      st.loggedIn !== true
        ? st.loggedIn === false
          ? "not logged in"
          : "status unknown"
        : loggedOut > 0
          ? `${loggedOut} ${loggedOut === 1 ? "account" : "accounts"} not logged in`
          : null;
    out.push({ engine, label, tone: note ? "warn" : "ok", note, title: `${label}: ${stateText(st)}${note && st.loggedIn === true ? ` (${note})` : ""}` });
  }
  return out;
}

export function stateText(st: EngineState): string {
  if (!st.installed) return "not installed";
  if (st.loggedIn === true && st.providers?.length) return `providers: ${st.providers.join(", ")}`;
  if (st.loggedIn === true) return st.account ? `logged in as ${st.account}` : "logged in";
  if (st.loggedIn === false) return "not logged in";
  return st.error || "status unknown";
}
