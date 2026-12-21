// OS notifications: daemon-driven rich banners, native macOS actions and inline
// reply (via UNUserNotificationCenter in the Tauri shell), browser Notification
// fallback, cross-device auto-dismissal, and desktop idle/presence reporting.

import { useEffect, useState } from "react";
import type { AgentEvent, NotifyAction, NotifyMessage, SessionMeta, Status } from "./protocol";
import { duration } from "./thread";
import { inMobileApp } from "./mobile";

export type Notice = "approval" | "finished" | "failed";

/** A finished turn shorter than this is not worth a banner: the user was
 *  hardly away. Approvals and failures always are, since they wait on them. */
export const MIN_TURN_MS = 60_000;

/** What a session's change of status means for the user, if anything. A
 *  session seen for the first time (`prev` unset) is not news. */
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
  /** The session shown in the window right now. */
  openSessionId: string | null;
}

/** Only when the user is not already looking at that session. A note that
 *  names no session is for the user wherever they are. */
export function shouldNotify(where: Where, sessionId: string | null): boolean {
  if (!where.enabled) return false;
  return !(sessionId !== null && where.focused && where.openSessionId === sessionId);
}

/** What the current turn did, from its events, so a banner can say it. */
export interface TurnInfo {
  startedAt?: number;
  ms?: number;
  answer?: string;
  approval?: { title: string; detail: string; question?: boolean };
  error?: string;
}

/** Agent text as one plain line for a banner. Untrusted, but a notification
 *  shows plain text only. */
export function plainLine(text: string, max = 160): string {
  const line = text
    .replace(/```[^\n]*\n?/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#+|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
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
  return { title: title.trim() || "Switchyard", body };
}

/** Combine daemon `subtitle` and `body` cleanly for platforms without a native subtitle line (browsers). */
export function formatBannerBody(note: { subtitle?: string; body?: string }): string | undefined {
  const sub = note.subtitle?.trim();
  const body = note.body?.trim();
  if (sub && body) return `${sub} · ${body}`;
  return body || sub || undefined;
}

/** Fallback status watcher used only when connected to an older yardd that does
 *  not ship the daemon-side notification engine (`snapshot.notify.version >= 2`). */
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

export interface Note extends NotifyMessage {
  title: string;
  subtitle?: string;
  body?: string;
  sessionId?: string;
  hostId?: string;
  url?: string;
  actions?: NotifyAction[];
  actionToken?: string;
}

export interface NotifyActionEvent {
  action: string;
  id?: string;
  collapseId?: string;
  sessionId?: string;
  hostId?: string;
  url?: string;
  actionToken?: string;
  text?: string;
}

const KEY = "yard.notifications";
export const isEnabled = () => localStorage.getItem(KEY) === "on";

/** The desktop app's window exposes Tauri's IPC; a plain browser does not. */
export const tauriInvoke = (): ((cmd: string, args?: object) => Promise<unknown>) | undefined =>
  (window as any).__TAURI__?.core?.invoke;

export const clientKind = (): "desktop" | "mobile" | "web" =>
  inMobileApp() ? "mobile" : tauriInvoke() ? "desktop" : "web";

let nativeMacCache: Promise<boolean> | null = null;
async function hasNativeMacNotify(): Promise<boolean> {
  const invoke = tauriInvoke();
  if (!invoke) return false;
  nativeMacCache ??= invoke("notify_available")
    .then((v) => v === true)
    .catch(() => false);
  return nativeMacCache;
}

/** Turning them on asks for permission the first time. */
export async function enable(): Promise<"on" | "blocked" | "unsupported"> {
  if (inMobileApp()) {
    const granted = await (window as any).SwitchyardMobile.requestNotifications();
    if (granted) localStorage.setItem(KEY, "on");
    return granted ? "on" : "blocked";
  }
  const invoke = tauriInvoke();
  let granted: boolean;
  if (invoke) {
    try {
      if (await hasNativeMacNotify()) {
        const current = await invoke("notify_permission");
        granted = current === "granted" || (await invoke("notify_request_permission")) === "granted";
      } else {
        granted = (await invoke("plugin:notification|is_permission_granted")) === true;
        if (!granted) granted = (await invoke("plugin:notification|request_permission")) === "granted";
      }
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
  blockedMac: "Notifications are blocked. Allow Switchyard in System Settings → Notifications.",
  unsupported: "This browser cannot show notifications.",
};

/** What the switch shows for the stored choice and the browser's permission
 *  (`null`: the desktop app, which checks asynchronously). */
export function switchState(stored: boolean, permission: NotificationPermission | "unsupported" | null): { on: boolean; hint: string | null } {
  if (!stored || permission === null || permission === "granted") return { on: stored, hint: null };
  if (permission === "denied") return { on: false, hint: HINT.blocked };
  if (permission === "unsupported") return { on: false, hint: HINT.unsupported };
  return { on: false, hint: null };
}

const permissionNow = (): NotificationPermission | "unsupported" | null =>
  tauriInvoke() || inMobileApp() ? null : typeof Notification === "undefined" ? "unsupported" : Notification.permission;

/** Device-level OS notification switch, kept per browser/app. */
export function useNotifySetting() {
  const [initial] = useState(() => switchState(isEnabled(), permissionNow()));
  const [on, setOn] = useState(initial.on);
  const [hint, setHint] = useState<string | null>(initial.hint);

  useEffect(() => {
    const invoke = tauriInvoke();
    if (!invoke || !isEnabled()) return;
    let alive = true;
    (async () => {
      if (await hasNativeMacNotify()) {
        const perm = await invoke("notify_permission").catch(() => null);
        if (alive && perm === "denied") {
          setOn(false);
          setHint(HINT.blockedMac);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggle = async () => {
    setHint(null);
    if (on) {
      localStorage.setItem(KEY, "off");
      setOn(false);
      return;
    }
    const result = await enable();
    if (result === "on") setOn(true);
    else setHint(result === "blocked" && tauriInvoke() ? HINT.blockedMac : HINT[result]);
  };
  return { on, hint, toggle };
}

const CLICK_WINDOW_MS = 20_000;

/** Shows notes for the messages yardd sends, handles cross-device dismissals,
 *  and dispatches inline actions back to yardd. */
export function createNotifier(opts: {
  openSessionId(): string | null;
  open(sessionId: string): void;
  onAction?(ev: NotifyActionEvent): void;
}) {
  const watcher = new StatusWatcher();
  const managedHosts = new Set<string>();
  const webOpen = new Map<string, Notification>();

  const where = (): Where => ({
    enabled: isEnabled(),
    focused: document.hasFocus() && document.visibilityState === "visible",
    openSessionId: opts.openSessionId(),
  });
  const activate = (note: { sessionId?: string; url?: string }) => {
    window.focus();
    if (note.sessionId) opts.open(note.sessionId);
    else if (note.url) window.open(note.url, "_blank", "noopener,noreferrer");
  };

  let listening: Promise<boolean> | null = null;
  const listenLegacyTauri = () =>
    (listening ??= (async () => {
      const add = (window as any).__TAURI__?.core?.addPluginListener;
      if (!add) return false;
      try {
        await add("notification", "actionPerformed", (p: any) => {
          lastDesktop = null;
          const sessionId = p?.notification?.extra?.sessionId;
          if (typeof sessionId === "string") activate({ sessionId });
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

  // Native macOS UNUserNotificationCenter actions (Allow / Deny / Reply / Open).
  window.addEventListener("switchyard:notify-action", ((event: CustomEvent<NotifyActionEvent>) => {
    const detail = event.detail;
    if (!detail) return;
    if (!detail.action || detail.action === "open") {
      activate(detail);
      return;
    }
    opts.onAction?.(detail);
  }) as EventListener);

  const dismiss = async (ids: string[]) => {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return;
    for (const k of unique) {
      const n = webOpen.get(k);
      if (n) {
        try {
          n.close();
        } catch {}
        webOpen.delete(k);
      }
    }
    const invoke = tauriInvoke();
    if (invoke && (await hasNativeMacNotify())) {
      await invoke("notify_dismiss", { ids: unique }).catch(() => {});
    }
  };

  const show = async (note: Note) => {
    if (inMobileApp()) {
      (window as any).SwitchyardMobile.notify(note);
      return;
    }
    const invoke = tauriInvoke();
    if (invoke) {
      try {
        if (await hasNativeMacNotify()) {
          await invoke("notify_show", { payload: note });
          return;
        }
        const clicks = await listenLegacyTauri();
        await invoke("plugin:notification|notify", {
          options: {
            title: note.title,
            body: formatBannerBody(note),
            extra: note.sessionId ? { sessionId: note.sessionId } : {},
          },
        });
        lastDesktop = !clicks && note.sessionId ? { sessionId: note.sessionId, at: Date.now() } : null;
      } catch (err) {
        console.error("notification failed", err);
      }
      return;
    }
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const tag = note.collapseId || (note.sessionId ? `yard:${note.sessionId}` : undefined);
    const body = formatBannerBody(note);
    const n = new Notification(note.title, { body, tag });
    if (note.id) webOpen.set(note.id, n);
    if (note.collapseId) webOpen.set(note.collapseId, n);
    n.onclose = () => {
      if (note.id && webOpen.get(note.id) === n) webOpen.delete(note.id);
      if (note.collapseId && webOpen.get(note.collapseId) === n) webOpen.delete(note.collapseId);
    };
    n.onclick = () => {
      n.close();
      activate(note);
    };
  };

  window.addEventListener("yard:notification", ((event: CustomEvent<Note>) => activate(event.detail)) as EventListener);

  return (msg: any) => {
    switch (msg.op) {
      case "snapshot":
        if (msg.notify?.version >= 2) managedHosts.add("local");
        else managedHosts.delete("local");
        watcher.seed(msg.sessions ?? [], "local");
        break;
      case "host.snapshot":
        if (msg.notify?.version >= 2) managedHosts.add(msg.hostId);
        else managedHosts.delete(msg.hostId);
        watcher.seed(msg.sessions ?? [], msg.hostId);
        break;
      case "event":
        if (msg.event) watcher.event(msg.sessionId, msg.event as AgentEvent);
        break;
      case "session.deleted":
        watcher.forget(msg.sessionId);
        void dismiss([`session:${msg.sessionId}`, `agent:${msg.sessionId}`]);
        break;
      case "session": {
        const session = msg.session as SessionMeta;
        const host = session.host || "local";
        const kind = watcher.change(session);
        // v2 yardd sends rich, presence-routed `notify` frames directly.
        if (managedHosts.has(host)) break;
        if (kind && shouldNotify(where(), session.id)) {
          void show({ ...noticeText(kind, session.title, watcher.info(session.id)), sessionId: session.id });
        }
        break;
      }
      case "notify": {
        const sessionId = typeof msg.sessionId === "string" ? msg.sessionId : null;
        if (shouldNotify(where(), sessionId)) {
          void show({
            id: msg.id,
            collapseId: msg.collapseId,
            kind: msg.kind,
            title: msg.title,
            subtitle: msg.subtitle,
            body: msg.body,
            sessionId: sessionId ?? undefined,
            hostId: msg.hostId,
            requestId: msg.requestId,
            category: msg.category,
            actions: msg.actions,
            actionToken: msg.actionToken,
            url: msg.url,
          });
        }
        break;
      }
      case "notify.dismiss": {
        const ids: string[] = [
          ...(Array.isArray(msg.ids) ? msg.ids : []),
          ...(Array.isArray(msg.collapseIds) ? msg.collapseIds : []),
        ];
        void dismiss(ids);
        break;
      }
    }
  };
}
