import { useState } from "react";
import type { AgentEvent, SessionMeta, Status } from "@/shared/api";
import { duration, inMobileApp, plainLine } from "@/shared/lib";

export type Notice = "approval" | "finished" | "failed";

export const MIN_TURN_MS = 60_000;

export function statusNotice(prev: Status | undefined, next: Status): Notice | null {
  if (prev === undefined || prev === next) return null;
  if (next === "needs_approval") return "approval";
  if (next === "error") return "failed";
  if (next === "idle" && (prev === "running" || prev === "needs_approval")) return "finished";
  return null;
}

export interface Where {
  enabled: boolean;
  focused: boolean;
  openSessionId: string | null;
}

export function shouldNotify(where: Where, sessionId: string | null): boolean {
  if (!where.enabled) return false;
  return !(sessionId !== null && where.focused && where.openSessionId === sessionId);
}

export interface TurnInfo {
  startedAt?: number;
  ms?: number;
  answer?: string;
  approval?: { title: string; detail: string; question?: boolean };
  error?: string;
}

export function noticeText(kind: Notice, title: string, info: TurnInfo = {}): { title: string; body: string } {
  const join = (head: string, rest?: string) => (rest ? `${head} · ${rest}` : head);
  let body: string;
  if (kind === "approval") {
    if (info.approval?.question) body = join("Has a question", plainLine(info.approval.title));
    else {
      const what = info.approval && plainLine([info.approval.title, info.approval.detail].filter(Boolean).join(": "));
      body = join("Needs your approval", what);
    }
  } else if (kind === "failed") {
    body = join(info.ms !== undefined ? `Failed after ${duration(info.ms)}` : "Failed", info.error && plainLine(info.error));
  } else {
    body = join(info.ms !== undefined ? `Done in ${duration(info.ms)}` : "Done", info.answer && plainLine(info.answer));
  }
  return { title: title.trim() || "Crew", body };
}

export class StatusWatcher {
  private seen = new Map<string, { status: Status; host: string }>();
  private ends = new Map<string, string>();
  private turns = new Map<string, TurnInfo>();

  constructor(private now: () => number = () => Date.now()) {}

  event(id: string, ev: AgentEvent) {
    const turn = this.turns.get(id) ?? {};
    switch (ev.type) {
      case "turn_started":
        this.turns.set(id, { startedAt: this.now() });
        return;
      case "assistant_message":
        if (ev.text.trim()) turn.answer = ev.text;
        break;
      case "approval_request":
        turn.approval = { title: ev.title, detail: ev.detail, ...(ev.kind === "question" ? { question: true } : {}) };
        break;
      case "error":
        turn.error = ev.message;
        break;
      case "turn_completed":
        this.turnEnded(id, String(ev.status));
        if (turn.startedAt !== undefined) turn.ms = this.now() - turn.startedAt;
        break;
      default:
        return;
    }
    this.turns.set(id, turn);
  }

  info(id: string): TurnInfo {
    return this.turns.get(id) ?? {};
  }

  seed(sessions: SessionMeta[], host = "local") {
    for (const [id, s] of this.seen) if (s.host === host) this.seen.delete(id);
    for (const s of sessions) this.seen.set(s.id, { status: s.status, host: s.host || "local" });
  }

  turnEnded(id: string, status: string) {
    this.ends.set(id, status);
  }

  change(session: SessionMeta): Notice | null {
    const prev = this.seen.get(session.id)?.status;
    this.seen.set(session.id, { status: session.status, host: session.host || "local" });
    const kind = statusNotice(prev, session.status);
    const end = this.ends.get(session.id);
    this.ends.delete(session.id);
    if (kind !== "finished") return kind;
    if (end === "failed") return "failed";
    if (end === "interrupted") return null;
    if (session.automation) return null;
    const ms = this.turns.get(session.id)?.ms;
    return ms !== undefined && ms < MIN_TURN_MS ? null : kind;
  }

  forget(id: string) {
    this.seen.delete(id);
    this.ends.delete(id);
    this.turns.delete(id);
  }
}

export interface Note {
  title: string;
  body?: string;
  sessionId?: string;
  url?: string;
}

const KEY = "yard.notifications";
export const isEnabled = () => localStorage.getItem(KEY) === "on";

const tauriInvoke = (): ((cmd: string, args?: object) => Promise<unknown>) | undefined => (window as any).__TAURI__?.core?.invoke;

export async function enable(): Promise<"on" | "blocked" | "unsupported"> {
  if (inMobileApp()) {
    const granted = await (window as any).CrewMobile.requestNotifications();
    if (granted) localStorage.setItem(KEY, "on");
    return granted ? "on" : "blocked";
  }
  const invoke = tauriInvoke();
  let granted: boolean;
  if (invoke) {
    try {
      granted = (await invoke("plugin:notification|is_permission_granted")) === true;
      if (!granted) granted = (await invoke("plugin:notification|request_permission")) === "granted";
    } catch (err) {
      console.error("notification permission failed", err);
      return "unsupported";
    }
  } else {
    if (typeof Notification === "undefined") return "unsupported";
    granted = Notification.permission === "granted" || (Notification.permission !== "denied" && (await Notification.requestPermission()) === "granted");
  }
  if (granted) localStorage.setItem(KEY, "on");
  return granted ? "on" : "blocked";
}

export const HINT = {
  blocked: "Notifications are blocked. Allow them for this site in the browser's settings.",
  unsupported: "This browser cannot show notifications.",
};

export function switchState(stored: boolean, permission: NotificationPermission | "unsupported" | null): { on: boolean; hint: string | null } {
  if (!stored || permission === null || permission === "granted") return { on: stored, hint: null };
  if (permission === "denied") return { on: false, hint: HINT.blocked };
  if (permission === "unsupported") return { on: false, hint: HINT.unsupported };
  return { on: false, hint: null };
}

const permissionNow = (): NotificationPermission | "unsupported" | null =>
  tauriInvoke() || inMobileApp() ? null : typeof Notification === "undefined" ? "unsupported" : Notification.permission;

export function useNotifySetting() {
  const [initial] = useState(() => switchState(isEnabled(), permissionNow()));
  const [on, setOn] = useState(initial.on);
  const [hint, setHint] = useState<string | null>(initial.hint);
  const toggle = async () => {
    setHint(null);
    if (on) {
      localStorage.setItem(KEY, "off");
      setOn(false);
      return;
    }
    const result = await enable();
    if (result === "on") setOn(true);
    else setHint(HINT[result]);
  };
  return { on, hint, toggle };
}

const CLICK_WINDOW_MS = 20_000;

export function createNotifier(opts: { openSessionId(): string | null; open(sessionId: string): void }) {
  const watcher = new StatusWatcher();
  const where = (): Where => ({
    enabled: isEnabled(),
    focused: document.hasFocus() && document.visibilityState === "visible",
    openSessionId: opts.openSessionId(),
  });
  const activate = (note: Note) => {
    window.focus();
    if (note.sessionId) opts.open(note.sessionId);
    else if (note.url) window.open(note.url, "_blank", "noopener,noreferrer");
  };

  let listening: Promise<boolean> | null = null;
  const listen = () =>
    (listening ??= (async () => {
      const add = (window as any).__TAURI__?.core?.addPluginListener;
      if (!add) return false;
      try {
        await add("notification", "actionPerformed", (p: any) => {
          lastDesktop = null;
          const sessionId = p?.notification?.extra?.sessionId;
          if (typeof sessionId === "string") activate({ title: "", sessionId });
        });
        return true;
      } catch (err) {
        console.error("notification clicks are not reported", err);
        return false;
      }
    })());
  let lastDesktop: { sessionId: string; at: number } | null = null;
  window.addEventListener("focus", () => {
    const last = lastDesktop;
    lastDesktop = null;
    if (last && Date.now() - last.at < CLICK_WINDOW_MS) opts.open(last.sessionId);
  });

  const show = async (note: Note) => {
    if (inMobileApp()) {
      (window as any).CrewMobile.notify(note);
      return;
    }
    const invoke = tauriInvoke();
    if (invoke) {
      try {
        const clicks = await listen();
        await invoke("plugin:notification|notify", {
          options: { title: note.title, body: note.body, extra: note.sessionId ? { sessionId: note.sessionId } : {} },
        });
        lastDesktop = !clicks && note.sessionId ? { sessionId: note.sessionId, at: Date.now() } : null;
      } catch (err) {
        console.error("notification failed", err);
      }
      return;
    }
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const n = new Notification(note.title, { body: note.body, tag: note.sessionId ? `yard:${note.sessionId}` : undefined });
    n.onclick = () => {
      n.close();
      activate(note);
    };
  };

  window.addEventListener("yard:notification", ((event: CustomEvent<Note>) => activate(event.detail)) as EventListener);
  return (msg: any) => {
    switch (msg.op) {
      case "snapshot":
        watcher.seed(msg.sessions ?? [], "local");
        break;
      case "host.snapshot":
        watcher.seed(msg.sessions ?? [], msg.hostId);
        break;
      case "event":
        if (msg.event) watcher.event(msg.sessionId, msg.event as AgentEvent);
        break;
      case "session.deleted":
        watcher.forget(msg.sessionId);
        break;
      case "session": {
        const session = msg.session as SessionMeta;
        const kind = watcher.change(session);
        if (kind && shouldNotify(where(), session.id)) void show({ ...noticeText(kind, session.title, watcher.info(session.id)), sessionId: session.id });
        break;
      }
      case "notify": {
        const sessionId = typeof msg.sessionId === "string" ? msg.sessionId : null;
        if (shouldNotify(where(), sessionId)) void show({ title: msg.title, body: msg.body, sessionId: sessionId ?? undefined, url: msg.url });
        break;
      }
    }
  };
}
