import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { returnToComposer } from "@/entities/draft";
import { rememberSession } from "@/entities/engine";
import { peekKey, peekResult, prPeeks } from "@/entities/pull-request";
import { mateOfSlackRoute } from "@/entities/slack";
import {
  type Actions,
  type FileRead,
  historyLoaded,
  hostOnline,
  initial,
  type PromptSkill,
  type State,
  type UploadTarget,
  type VoiceChange,
  voiceHostOrder,
} from "@/entities/yard";
import { createNotifier } from "@/features/notifications";
import {
  type Agent,
  type Artifact,
  type Attachment,
  type Automation,
  type DesignAccount,
  hostOf,
  type KillReply,
  type QueueReturned,
  type SlackChannel,
  type SlackPerson,
  type SlackSearchHit,
  type SlackView,
  type VoiceStatus,
} from "@/shared/api";
import { parseHash, routeHash } from "@/shared/config";
import { base64ToBlob, fileError, fileToBase64, inMobileApp, Replies, tooLarge, type WidgetRecord } from "@/shared/lib";
import { go, reduce } from "./reducer";

const thumbs = new Map<string, Promise<string>>();
const widgets = new Map<string, Promise<{ widget?: WidgetRecord; error?: string }>>();

function socketUrl(): string {
  const override = (import.meta as any).env?.VITE_YARD_WS as string | undefined;
  if (override) return override;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}

const onHost = (host: string, msg: object) => (host === "local" ? msg : { ...msg, host });

export function useYard(): { state: State; actions: Actions; navigation: { back: boolean; forward: boolean } } {
  const [state, dispatch] = useReducer(reduce, initial, (s) => go(s, parseHash(location.hash)));
  const socket = useRef<WebSocket | null>(null);
  const opened = useRef(new Set<string>());
  const termListeners = useRef(new Set<(msg: any) => void>());
  const replies = useRef(new Replies());
  const routeRef = useRef(state.route);
  routeRef.current = state.route;
  const sessionsRef = useRef(state.sessions);
  sessionsRef.current = state.sessions;
  const agentsRef = useRef(state.agents);
  agentsRef.current = state.agents;
  const stateRef = useRef(state);
  stateRef.current = state;
  const notifier = useRef<((msg: any) => void) | null>(null);
  notifier.current ??= createNotifier({
    openSessionId: () => {
      const route = routeRef.current;
      if (route.page === "session") return route.id;
      return route.page === "agent" ? (agentsRef.current.find((a) => a.id === route.id)?.chat ?? null) : null;
    },
    open: (id) => {
      const session = sessionsRef.current[id];
      if (!session) return;
      const agent = session.agent && (!session.host || session.host === "local") ? agentsRef.current.find((a) => a.id === session.agent) : undefined;
      dispatch({ t: "route", route: agent ? { page: "agent", id: agent.id } : { page: "session", id } });
    },
  });

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const ws = new WebSocket(socketUrl());
      socket.current = ws;
      ws.onopen = () => {
        opened.current.clear();
        dispatch({ t: "socket", connected: true });
      };
      ws.onmessage = (e) => {
        let msg: any;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (msg.op === "snapshot" && inMobileApp()) {
          if (msg.mobile) ws.send(JSON.stringify({ op: "mobile.connected" }));
          (window as any).CrewMobile.connected();
        }
        if (replies.current.take(msg)) return;
        notifier.current!(msg);
        if (msg.op === "error" && msg.sessionId && (msg.for === "term.open" || msg.for === "term.new")) {
          termListeners.current.forEach((listener) => listener({ ...msg, op: "term.error" }));
        } else if (typeof msg.op === "string" && msg.op.startsWith("term.")) {
          termListeners.current.forEach((listener) => listener(msg));
        } else if (msg.op === "queue.returned") {
          const back = msg as QueueReturned;
          if (back.text || back.attachments?.length) returnToComposer(back.sessionId, back.text ?? "", back.attachments);
        } else {
          dispatch({ t: "server", msg });
        }
      };
      ws.onclose = () => {
        replies.current.failAll("The connection to yardd dropped. Try again.");
        dispatch({ t: "socket", connected: false });
        if (!stopped) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    const resume = () => {
      clearTimeout(retry);
      const ws = socket.current;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      replies.current.failAll("Reconnecting to yardd.");
      dispatch({ t: "socket", connected: false });
      connect();
    };
    window.addEventListener("yard:resume", resume);
    return () => {
      stopped = true;
      window.removeEventListener("yard:resume", resume);
      clearTimeout(retry);
      socket.current?.close();
    };
  }, []);

  const post = (msg: object) => {
    const ws = socket.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const slackFrom = useRef<string | null>(null);
  slackFrom.current = state.slackFrom;
  const inboxOp = <T extends object>(msg: T) => (slackFrom.current ? { ...msg, host: slackFrom.current } : msg);
  const slackFiles = useRef(new Map<string, Promise<{ url?: string; mime?: string; error?: string }>>());

  const ask = async (msg: object, timeoutMs: number): Promise<any> => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return { error: "Not connected to yardd." };
    const ref = replies.current.ref();
    const reply = replies.current.wait(ref, timeoutMs);
    ws.send(JSON.stringify({ ...msg, ref }));
    return reply;
  };

  const upload = async (file: File, target: UploadTarget): Promise<Attachment> => {
    const big = tooLarge(file.size);
    if (big) throw new Error(big);
    const data = await fileToBase64(file);
    const reply = await ask({ op: "attach.put", name: file.name, mime: file.type, data, ...target }, 5 * 60_000);
    if (reply.error || !reply.attachment) throw new Error(reply.error ?? "The upload failed.");
    return reply.attachment as Attachment;
  };

  const voiceHosts = useRef(new Map<string, { at: number; ok: Promise<boolean> }>());
  const hostVoice = (host: string): Promise<boolean> => {
    const known = voiceHosts.current.get(host);
    if (known && Date.now() - known.at < 60_000) return known.ok;
    const where = host === "local" ? {} : { host };
    const ok = ask({ op: "voice.status", ...where }, 15_000).then(
      (reply) => !!reply?.voice?.available,
      () => false,
    );
    const entry = { at: Date.now(), ok };
    voiceHosts.current.set(host, entry);
    void ok.then((yes) => {
      if (!yes) entry.at = Date.now() - 59_500;
    });
    return ok;
  };
  const voiceReady = async (target: UploadTarget): Promise<boolean> => {
    const now = stateRef.current;
    const own = target.sessionId ? hostOf(sessionsRef.current[target.sessionId]) : (target.host ?? "local");
    for (const host of voiceHostOrder(now, own)) {
      if (await hostVoice(host)) return true;
    }
    return false;
  };

  const voiceSettings = async (host: string, change?: VoiceChange): Promise<VoiceStatus> => {
    const where = host === "local" ? {} : { host };
    const op = !change
      ? { op: "voice.status" }
      : "download" in change
        ? { op: "voice.model.get", model: change.download }
        : { op: "voice.configure", ...change };
    const reply = await ask({ ...op, ...where }, 15_000);
    if (!reply?.voice) throw new Error(reply?.error ?? "The host did not answer.");
    if (change) voiceHosts.current.delete(host);
    return reply as VoiceStatus;
  };

  const transcribe = async (audio: Blob, target: UploadTarget): Promise<string> => {
    const data = await fileToBase64(audio);
    const now = stateRef.current;
    const own = target.sessionId ? hostOf(sessionsRef.current[target.sessionId]) : (target.host ?? "local");
    let last = "Voice input is not available on this host.";
    for (const host of voiceHostOrder(now, own)) {
      if (!(await hostVoice(host))) continue;
      const reply = await ask({ op: "voice.transcribe", data, mime: audio.type, host }, 2 * 60_000);
      if (!reply.error) return String(reply.text ?? "");
      last = String(reply.error);
      if (reply.code !== "no-transcriber") break;
      voiceHosts.current.delete(host);
    }
    throw new Error(last);
  };

  const attachmentUrl = (sessionId: string, a: Attachment): Promise<string> => {
    const key = `${sessionId}\n${a.id}`;
    let url = thumbs.get(key);
    if (!url) {
      url = ask({ op: "attach.get", sessionId, id: a.id }, 2 * 60_000).then((reply) => {
        if (reply.error || typeof reply.data !== "string") throw new Error(reply.error ?? "No data.");
        return URL.createObjectURL(base64ToBlob(reply.data, reply.mime || a.mime));
      });
      url.catch(() => thumbs.delete(key));
      thumbs.set(key, url);
    }
    return url;
  };

  const readFile = async (sessionId: string, path: string): Promise<FileRead> => {
    const reply = await ask({ op: "file.get", sessionId, path }, 2 * 60_000);
    if (reply.error || typeof reply.data !== "string") return { error: fileError(reply) };
    const blob = base64ToBlob(reply.data, "application/octet-stream");
    return {
      name: typeof reply.name === "string" && reply.name ? reply.name : "file",
      path: typeof reply.path === "string" ? reply.path : path,
      data: new Uint8Array(await blob.arrayBuffer()),
    };
  };

  const agentChat = state.route.page === "agent" ? (state.agents.find((a) => a.id === (state.route as { id: string }).id)?.chat ?? null) : null;
  const slackWork = state.route.page === "slack" ? state.route.work : undefined;
  const routeId =
    state.route.page === "session" || state.route.page === "review"
      ? state.route.id
      : slackWork && state.sessions[slackWork]
        ? slackWork
        : agentChat && state.sessions[agentChat]
          ? agentChat
          : null;
  const routeHost = routeId ? hostOf(state.sessions[routeId]) : "local";
  const online = routeId ? hostOnline(state, routeHost) : false;
  const loaded = routeId ? historyLoaded(state, routeId) : false;
  useEffect(() => {
    if (routeId && !loaded) opened.current.delete(routeId);
    if (!routeId || !online || opened.current.has(routeId)) return;
    opened.current.add(routeId);
    post({ op: "session.open", sessionId: routeId });
    post({ op: "changes.get", sessionId: routeId });
  }, [routeId, online, state.hostEpoch]);

  const [nav, setNav] = useState<{ key: string; index: number }>(() => history.state?.yard ?? { key: crypto.randomUUID?.() ?? String(Date.now()), index: 0 });
  const tipKey = `yard.history.${nav.key}`;
  const [tip, setTip] = useState(() => Math.max(nav.index, Number(sessionStorage.getItem(tipKey)) || 0));
  const hash = routeHash(state.route);
  useEffect(() => {
    if (state.restore) return;
    if (location.hash === hash) {
      if (!history.state?.yard) history.replaceState({ yard: nav }, "", hash);
      return;
    }
    const shown = parseHash(location.hash);
    const stale =
      !location.hash ||
      (shown.page === "session" && !state.sessions[shown.id]) ||
      !!mateOfSlackRoute(shown, state.slackInbox, state.agents, state.slack?.agentApps);
    if (stale) {
      history.replaceState({ yard: nav }, "", hash);
    } else {
      const next = { ...nav, index: nav.index + 1 };
      history.pushState({ yard: next }, "", hash);
      sessionStorage.setItem(tipKey, String(next.index));
      setNav(next);
      setTip(next.index);
    }
  }, [hash, state.restore]);
  useEffect(() => {
    const navigate = () => {
      const entry = history.state?.yard;
      if (entry?.key === nav.key) {
        setNav(entry);
      } else {
        const next = { key: crypto.randomUUID?.() ?? String(Date.now()), index: 0 };
        history.replaceState({ yard: next }, "", location.href);
        setNav(next);
        setTip(0);
      }
      dispatch({ t: "route", route: parseHash(location.hash) });
    };
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [nav.key]);

  const unknownEngines = state.connected
    ? ["local", ...state.hosts.map((h) => h.id)].filter((h) => hostOnline(state, h) && state.host[h] && !state.engines[h]).join(" ")
    : "";
  useEffect(() => {
    for (const h of unknownEngines.split(" ").filter(Boolean)) post(onHost(h, { op: "engines.status" }));
  }, [unknownEngines]);

  const saveAutomation = async (host: string, automation: Partial<Automation>) => {
    const reply = await ask(onHost(host, { op: "automation.save", automation }), 30_000);
    return reply.error || !reply.automation ? { error: reply.error ?? "The automation was not saved." } : { automation: reply.automation as Automation };
  };
  const killProc = async (sessionId: string, pid: number, start: number | undefined, signal: "term" | "kill", tree: boolean) => {
    const reply = await ask({ op: "session.kill", sessionId, pid, start, signal, tree }, 30_000);
    return reply.error ? { error: reply.error as string, hostId: reply.hostId as string | undefined } : (reply as KillReply);
  };
  const runAutomation = async (host: string, id: string) => {
    const reply = await ask(onHost(host, { op: "automation.run", id, force: true }), 5 * 60_000);
    return reply.error ? { error: reply.error as string } : { outcome: reply.outcome, sessionId: reply.sessionId, reason: reply.reason };
  };

  const actions = useMemo<Actions>(
    () => ({
      askAgent: async (agentId, text, attachments) => {
        const reply = await ask({ op: "agent.ask", agentId, text, attachments }, 60_000);
        if (reply.op !== "created" || typeof reply.sessionId !== "string") return { error: reply.error ?? "The message was not sent." };
        dispatch({ t: "route", route: { page: "agent", id: agentId } });
        return { sessionId: reply.sessionId };
      },
      saveAgent: async (agent) => {
        const reply = await ask({ op: "agent.save", agent }, 30_000);
        return reply.error || !reply.agent ? { error: reply.error ?? "The agent was not saved." } : { agent: reply.agent as Agent };
      },
      deleteAgent: async (id) => {
        const reply = await ask({ op: "agent.delete", id }, 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      agentSeen: (id) => post({ op: "agent.seen", agentId: id }),
      newAgent: async (choice) => {
        const reply = await ask({ op: "agent.new", ...choice }, 30_000);
        if (reply.error || !reply.agent) return { error: reply.error ?? "No agent was made." };
        dispatch({ t: "route", route: { page: "agent", id: reply.agent.id } });
        return { agent: reply.agent as Agent };
      },
      answerRequest: (id, part, allow) => post({ op: "agent.request", id, part, allow }),
      slackAppPeople: (agentId, cursor) => ask({ op: "slack.app.people", agentId, cursor }, 60_000),
      slackApp: async (op, fields) => {
        const reply = await ask({ ...fields, op }, 60_000);
        return reply.error ? { error: reply.error as string } : { slack: reply.slack as SlackView };
      },
      go: (route) => dispatch({ t: "route", route }),
      listSkills: async (host, cwd) => {
        const reply = await ask(onHost(host, { op: "skills.list", cwd }), 10_000);
        return Array.isArray(reply.skills) ? (reply.skills as PromptSkill[]) : [];
      },
      dismissError: () => dispatch({ t: "dismiss" }),
      create: (input) => post({ op: "session.create", ...input }),
      post,
      onTerm: (listener) => {
        termListeners.current.add(listener);
        return () => termListeners.current.delete(listener);
      },
      send: (sessionId, text, attachments) => {
        const session = sessionsRef.current[sessionId];
        if (session) rememberSession(session);
        post(attachments?.length ? { op: "session.send", sessionId, text, attachments } : { op: "session.send", sessionId, text });
      },
      upload,
      transcribe,
      voiceReady,
      voiceSettings,
      attachmentUrl,
      readFile,
      setModel: (sessionId, model, effort) => {
        const session = sessionsRef.current[sessionId];
        if (session) rememberSession({ ...session, model, effort });
        post({ op: "session.setModel", sessionId, model, effort });
      },
      setServiceTier: (sessionId, serviceTier) => post({ op: "session.setServiceTier", sessionId, serviceTier }),
      setPermission: (sessionId, permission) => post({ op: "session.setPermission", sessionId, permission }),
      handoff: (sessionId, engine, model, effort, account) => post({ op: "session.handoff", sessionId, engine, model, effort, account }),
      handoffToHost: async ({ sessionId, host, cwd, base, ...model }) => {
        const reply = await ask({ op: "session.handoff", sourceSessionId: sessionId, destination: { host, cwd, base }, ...model }, 6 * 60_000);
        if (reply.op !== "created" || typeof reply.sessionId !== "string") {
          const error = reply.error ?? "Could not confirm the handover. Check the destination before trying again.";
          return { error: /unknown op|missing `engine`|missing `sessionId`/.test(error) ? "Update Crew on both hosts to hand over between them." : error };
        }
        dispatch({ t: "server", msg: reply });
        return {};
      },
      linkSession: (sessionId, parent) => post({ op: "session.link", sessionId, parent }),
      unlinkHandover: (sessionId) => post({ op: "session.link", sessionId, parent: null, unlinkHandover: true }),
      interrupt: (sessionId) => post({ op: "session.interrupt", sessionId }),
      loadPressure: (host, before) => {
        dispatch({ t: "pressureLoading", host });
        post({ op: "host.pressure", host, before });
      },
      connectorResolve: (sessionId, requestId, service, outcome) => post({ op: "connector.resolve", sessionId, requestId, service, outcome }),
      designAccounts: async (sessionId) => {
        const reply = await ask({ op: "design.accounts", sessionId }, 30_000);
        if (reply.error || !Array.isArray(reply.accounts)) return { error: reply.error ?? "The accounts did not load." };
        return { accounts: reply.accounts as DesignAccount[], suggested: reply.suggested ?? null, last: reply.last ?? null };
      },
      startDesign: async (sessionId, brief, account, requestId, remember = true) => {
        const reply = await ask({ op: "design.start", sessionId, account, remember, ...brief, ...(requestId ? { requestId } : {}) }, 120_000);
        return reply.op === "created" && typeof reply.sessionId === "string"
          ? { sessionId: reply.sessionId }
          : { error: reply.error ?? "The design did not start." };
      },
      declineDesign: (sessionId, requestId) => post({ op: "design.decline", sessionId, requestId }),
      continueDesign: async (sessionId, account) => {
        const reply = await ask({ op: "design.continue", sessionId, account }, 120_000);
        return reply.op === "created" && typeof reply.sessionId === "string"
          ? { sessionId: reply.sessionId }
          : { error: reply.error ?? "The design did not continue." };
      },
      pickDesign: async (sessionId, direction, round) => {
        const reply = await ask({ op: "design.pick", sessionId, direction, round }, 30_000);
        return reply.op === "design.picked" ? {} : { error: reply.error ?? "The pick did not go through." };
      },
      designFrame: async (sessionId, round, name) => {
        const reply = await ask({ op: "design.frame", sessionId, round, name }, 30_000);
        return typeof reply.html === "string" ? { html: reply.html } : { error: reply.error ?? "The frame did not load." };
      },
      approve: (sessionId, requestId, decision, answers) => {
        dispatch({ t: "deciding", sessionId, requestId });
        post(answers ? { op: "session.approve", sessionId, requestId, decision, answers } : { op: "session.approve", sessionId, requestId, decision });
      },
      loadChanges: (sessionId) => post({ op: "changes.get", sessionId }),
      startNow: (sessionId) => post({ op: "session.startNow", sessionId }),
      remove: (sessionId, removeWorktree) =>
        post(removeWorktree ? { op: "session.delete", sessionId, removeWorktree: true } : { op: "session.delete", sessionId }),
      loadBranches: (cwd, host) => post(host === "local" ? { op: "git.branches", cwd } : { op: "git.branches", cwd, host }),
      listDirs: (path, host) => post(host === "local" ? { op: "fs.dirs", path } : { op: "fs.dirs", path, host }),
      refreshUsage: async (host, engine, account) => {
        const reply = await ask(onHost(host, { op: "usage.refresh", engine, account }), 65_000);
        return reply.error ? { error: String(reply.error) } : {};
      },
      resetUsage: async (host, engine, account, id) => {
        const reply = await ask(onHost(host, id ? { op: "usage.reset", engine, account, id } : { op: "usage.reset", engine, account }), 150_000);
        return reply.error ? { error: String(reply.error) } : { outcome: typeof reply.outcome === "string" ? reply.outcome : undefined };
      },
      loadPr: (sessionId) => post({ op: "pr.get", sessionId, linkOnly: true }),
      loadReview: (sessionId) =>
        ask({ op: "pr.review", sessionId }, 90_000).then((r) =>
          r.review ? { review: r.review } : { error: String(r.error ?? "The pull request could not be read.") },
        ),
      writeStory: (sessionId) =>
        ask({ op: "pr.story", sessionId }, 300_000).then((r) =>
          r.story ? { story: r.story } : { error: String(r.error ?? "The story could not be written.") },
        ),
      mergePr: (sessionId, number, method) =>
        ask({ op: "pr.merge", sessionId, number, method }, 60_000).then((r) => (r.ok ? { ok: true } : { error: String(r.error ?? "The merge failed.") })),
      approvePr: (sessionId, number) =>
        ask({ op: "pr.approve", sessionId, number }, 60_000).then((r) => (r.ok ? { ok: true } : { error: String(r.error ?? "The approval failed.") })),
      createdPrs: async (sessionId) => {
        const reply = await ask({ op: "pr.created", sessionId }, 10_000);
        return Array.isArray(reply.links) ? reply.links : { error: reply.error ?? "Pull requests could not be read." };
      },
      loadProcs: (sessionId) => post({ op: "session.procs", sessionId }),
      killProc,
      peekPr: (sessionId, url) => prPeeks.get(peekKey(sessionId, url), () => ask({ op: "pr.peek", sessionId, url }, 40_000).then(peekResult)),
      addHost: (input) => post({ op: "host.add", ...input }),
      removeHost: (hostId) => post({ op: "host.remove", hostId }),
      installHost: (hostId) => post({ op: "host.install", hostId }),
      saveAutomation,
      runAutomation,
      deleteAutomation: (host, id) => post(onHost(host, { op: "automation.delete", id })),
      rename: async (sessionId, title) => {
        const reply = await ask({ op: "session.rename", sessionId, title }, 10_000);
        return reply.op === "session.renamed" ? {} : { error: reply.error ?? "Couldn’t rename the session." };
      },
      setPinned: (sessionId, pinned) => post({ op: "session.update", sessionId, pinned }),
      unqueue: (sessionId, id, drop) => post(drop ? { op: "session.unqueue", sessionId, id, drop: true } : { op: "session.unqueue", sessionId, id }),
      steerQueued: (sessionId, id) => post({ op: "session.steer", sessionId, id }),
      setArchived: (sessionId, archived) => post({ op: "session.update", sessionId, archived }),
      setGroup: (sessionId, group) => post({ op: "session.update", sessionId, group }),
      place: (sessionId, update) => post({ op: "session.update", sessionId, ...update }),
      login: (host, engine, account) => post(onHost(host, { op: "login.start", engine, account })),
      loginCode: (host, engine, code, account) => post(onHost(host, { op: "login.code", engine, code, account })),
      loginChoose: (host, provider, method, account) => post(onHost(host, { op: "login.choose", engine: "opencode", provider, method, account })),
      listClaudeSessions: (host) => post(onHost(host, { op: "claude.sessions" })),
      importClaudeSession: (host, claudeSessionId) => {
        dispatch({ t: "server", msg: { op: "import.started" } });
        post(onHost(host, { op: "session.import", claudeSessionId }));
      },
      clearImportError: () => dispatch({ t: "server", msg: { op: "import.started" } }),
      loginCancel: (host, engine, account) => post(onHost(host, { op: "login.cancel", engine, account })),
      addAccount: (host, engine, name) => post(onHost(host, { op: "account.add", engine, name })),
      removeAccount: (host, id) => post(onHost(host, { op: "account.remove", id })),
      mcpStatus: (host, engine, account = "default") => {
        dispatch({ t: "server", msg: { op: "mcp.loading", host, engine, account } });
        post(onHost(host, { op: "mcp.status", engine, account }));
      },
      mcpAuth: (host, engine, account, server) => {
        dispatch({ t: "server", msg: { op: "mcp.auth", host, engine, account, server, state: "starting" } });
        post(onHost(host, { op: "mcp.auth", engine, account, server }));
      },
      mcpCallback: (host, engine, account, server, url) => {
        dispatch({ t: "server", msg: { op: "mcp.auth", host, engine, account, server, state: "sending" } });
        post(onHost(host, { op: "mcp.callback", engine, account, server, url }));
      },
      mcpReconnect: (host, engine, account, server) => {
        dispatch({ t: "server", msg: { op: "mcp.loading", host, engine, account } });
        post(onHost(host, { op: "mcp.reconnect", engine, account, server }));
      },
      mcpAdd: (host, engine, account, name, url) => {
        dispatch({ t: "server", msg: { op: "mcp.change", host, engine, account, name, state: "adding" } });
        post(onHost(host, { op: "mcp.add", engine, account, name, url }));
      },
      mcpRemove: (host, engine, account, server) => {
        dispatch({ t: "server", msg: { op: "mcp.change", host, engine, account, name: server, state: "removing" } });
        post(onHost(host, { op: "mcp.remove", engine, account, server }));
      },
      mcpChangeClear: (host, engine, account, name) => dispatch({ t: "server", msg: { op: "mcp.change", host, engine, account, name, state: null } }),
      mcpAuthClear: (host, engine, account, server) => dispatch({ t: "server", msg: { op: "mcp.auth", host, engine, account, server, state: null } }),
      slack: (op, fields = {}) => post({ ...fields, op }),
      slackLoad: (team, channel, opts = {}) => {
        dispatch({ t: "server", msg: { op: "slack.inbox.loading", team, channel, thread: opts.thread } });
        post(
          inboxOp({
            op: "slack.inbox.messages",
            team,
            channel,
            ...(opts.before ? { before: opts.before } : {}),
            ...(opts.thread ? { thread: opts.thread } : {}),
          }),
        );
      },
      slackRead: (team, channel, ts) => post(inboxOp({ op: "slack.inbox.read", team, channel, ts })),
      slackSend: async (team, channel, text, thread, mentions, people) => {
        const reply = await ask(
          inboxOp({
            op: "slack.inbox.send",
            team,
            channel,
            text,
            ...(thread ? { thread } : {}),
            ...(mentions?.length ? { mentions } : {}),
            ...(people?.length ? { people } : {}),
          }),
          30_000,
        );
        return reply.error ? { error: reply.error as string } : {};
      },
      slackFile: (team, channel, ts, id, thumb) => {
        const key = `${slackFrom.current ?? ""}/${team}/${channel}/${id}/${thumb ? "t" : "f"}`;
        let p = slackFiles.current.get(key);
        if (!p) {
          p = ask(inboxOp({ op: "slack.inbox.file", team, channel, ts, id, thumb }), 5 * 60_000).then((reply) => {
            if (reply.error || typeof reply.data !== "string") {
              slackFiles.current.delete(key);
              return { error: (reply.error as string | undefined) ?? "Slack did not send the file." };
            }
            const mime = (reply.mime as string | undefined) || "application/octet-stream";
            return { url: URL.createObjectURL(base64ToBlob(reply.data, mime)), mime };
          });
          slackFiles.current.set(key, p);
        }
        return p;
      },
      slackUpload: async (team, channel, files, text, thread, mentions, people) => {
        const big = files.map((f) => tooLarge(f.size)).find(Boolean);
        if (big) return { error: big };
        const sent = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, data: await fileToBase64(f) })));
        const reply = await ask(
          inboxOp({
            op: "slack.inbox.upload",
            team,
            channel,
            files: sent,
            text,
            ...(thread ? { thread } : {}),
            ...(mentions?.length ? { mentions } : {}),
            ...(people?.length ? { people } : {}),
          }),
          10 * 60_000,
        );
        return reply.error ? { error: reply.error as string } : {};
      },
      slackFavorite: (team, channel, on) => post(inboxOp({ op: "slack.inbox.favorite", team, channel, on })),
      slackMute: (team, channel, on, ifUnset) => post(inboxOp({ op: "slack.inbox.mute", team, channel, on, ifUnset })),
      slackPeople: async () => {
        const reply = await ask(inboxOp({ op: "slack.inbox.people" }), 30_000);
        return reply.error ? [] : ((reply.people as SlackPerson[] | undefined) ?? []);
      },
      slackNames: async (ids, agentId) => {
        if (!ids.length) return {};
        const reply = await ask({ op: "slack.people", ids, ...(agentId ? { agentId } : {}) }, 30_000);
        return reply.error ? {} : ((reply.people as Record<string, string> | undefined) ?? {});
      },
      slackSearch: async (query) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.search", query }), 10_000);
        return Array.isArray(reply.matches) ? (reply.matches as SlackSearchHit[]) : [];
      },
      slackOpenThread: async (team, channel) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.openThread", team, channel }), 120_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackSyncSeen: () => post(inboxOp({ op: "slack.inbox.sync.seen" })),
      slackSyncRetry: () => post(inboxOp({ op: "slack.inbox.sync.retry" })),
      slackChannels: async () => {
        const reply = await ask(inboxOp({ op: "slack.inbox.channels" }), 60_000);
        return reply.error ? { error: reply.error as string } : { channels: reply.channels as SlackChannel[] };
      },
      slackImport: async (channel, on) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.import", channel, on }), 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackAutoImport: async (on) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.autoImport", on }), 60_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      slackReact: async (team, channel, ts, name, add) => {
        const reply = await ask(inboxOp({ op: "slack.inbox.react", team, channel, ts, name, add }), 30_000);
        return reply.error ? { error: reply.error as string } : {};
      },
      openMermaid: async (sessionId, path) => {
        const reply = await ask({ op: "mermaid.openFile", sessionId, path }, 15_000);
        return reply.id ? { id: String(reply.id) } : { error: reply.error ?? "The diagram could not be opened." };
      },
      openMarkdown: async (sessionId, path) => {
        const reply = await ask({ op: "markdown.open", sessionId, path }, 15_000);
        return typeof reply.id === "string" ? reply.id : undefined;
      },
      readMarkdown: async (sessionId, path) => {
        const reply = await ask({ op: "markdown.get", sessionId, path }, 15_000);
        return typeof reply.text === "string" ? { text: reply.text } : { error: reply.error ?? "The Markdown file could not be read." };
      },
      saveMarkdown: async (sessionId, path, base, text) => {
        const reply = await ask({ op: "markdown.save", sessionId, path, base, text }, 15_000);
        return reply.op === "markdown.saved" ? {} : { error: reply.error ?? "The Markdown file could not be saved." };
      },
      mermaidBoard: async ({ sessionId, id }, graph) => {
        const reply = await ask({ op: "mermaid.toBoard", sessionId, id, graph }, 15_000);
        return reply.id ? { id: String(reply.id) } : { error: reply.error ?? "The board could not be created." };
      },
      loadArtifact: async (sessionId, id, version) => {
        const reply = await ask({ op: "artifact.get", sessionId, id, ...version }, 15_000);
        return reply.artifact ? { artifact: reply.artifact as Artifact } : { error: reply.error ?? "The artifact did not load." };
      },
      editArtifact: async ({ sessionId, id, revision }, patch, options) => {
        const reply = await ask({ op: "artifact.edit", sessionId, id, revision, patch, ...options }, 30_000);
        return reply.error ? { error: String(reply.error) } : {};
      },
      widget: (sessionId, id) => {
        const key = `${sessionId}\n${id}`;
        let p = widgets.get(key);
        if (!p) {
          p = ask({ op: "widget.get", sessionId, id }, 60_000).then((r) =>
            r.widget ? { widget: r.widget as WidgetRecord } : { error: r.error ?? "The widget did not load." },
          );
          p.then((r) => r.error && widgets.delete(key));
          widgets.set(key, p);
        }
        return p;
      },
      widgetCall: (sessionId, id, tool, args, allowNotionEmbed) =>
        ask({ op: "widget.call", sessionId, id, tool, arguments: args, ...(allowNotionEmbed ? { allowNotionEmbed: true } : {}) }, 150_000).then((r) =>
          r.error ? { error: String(r.error) } : { result: r.result },
        ),
    }),
    [],
  );

  return { state, actions, navigation: { back: nav.index > 0, forward: nav.index < tip } };
}
