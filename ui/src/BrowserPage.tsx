// The browser the agents share, live: the page's picture comes from Chromium
// (CDP screencast) and clicks and keys go back, so the owner can sign in to a
// site here and agents work in it signed in. See yardd's browser.rs.
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { Icon, MenuButton, PLUS, REFRESH } from "./App";
import { keyEvent, modifiers, toAddress, toPage } from "./browserView";
import { browserUrl, type State } from "./store";

const BACK = "M15 6l-6 6 6 6";
const CLOSE = "M18 6 6 18M6 6l12 12";

interface Tab { targetId: string; title: string; url: string }

export function BrowserPage({ state }: { state: State }) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [address, setAddress] = useState<string | null>(null);
  const [frame, setFrame] = useState(false);
  const picture = useRef<HTMLImageElement>(null);
  const typing = useRef<HTMLTextAreaElement>(null);
  const size = useRef({ width: 1280, height: 800 });
  const session = useRef<string | null>(null);
  const link = useRef<{ call(method: string, params?: object, sessionId?: string | null): Promise<any> } | null>(null);

  useEffect(() => {
    const ws = new WebSocket(browserUrl());
    const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
    let next = 1;
    const call = (method: string, params: object = {}, sessionId?: string | null) =>
      new Promise<any>((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) return reject(new Error("not connected"));
        waiting.set(next, { resolve, reject });
        ws.send(JSON.stringify({ id: next++, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    link.current = { call };
    const isPage = (t: any) => t.type === "page" && !t.url.startsWith("devtools://");
    ws.onopen = () => {
      setProblem(null);
      // Existing tabs come as targetCreated too.
      call("Target.setDiscoverTargets", { discover: true }).catch(() => {});
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id) {
        const w = waiting.get(msg.id);
        waiting.delete(msg.id);
        return msg.error ? w?.reject(new Error(msg.error.message)) : w?.resolve(msg.result);
      }
      const p = msg.params;
      if (msg.method === "Target.targetCreated" || msg.method === "Target.targetInfoChanged") {
        const t = p.targetInfo;
        if (!isPage(t)) return;
        setTabs((all) => (all.some((x) => x.targetId === t.targetId) ? all.map((x) => (x.targetId === t.targetId ? t : x)) : [...all, t]));
      } else if (msg.method === "Target.targetDestroyed") {
        setTabs((all) => all.filter((x) => x.targetId !== p.targetId));
      } else if (msg.sessionId && msg.sessionId === session.current) {
        if (msg.method === "Page.screencastFrame") {
          call("Page.screencastFrameAck", { sessionId: p.sessionId }, msg.sessionId).catch(() => {});
          size.current = { width: p.metadata.deviceWidth, height: p.metadata.deviceHeight };
          if (picture.current) picture.current.src = `data:image/jpeg;base64,${p.data}`;
          setFrame(true);
        } else if (msg.method === "Page.loadEventFired") {
          // targetInfoChanged comes before the page has its title.
          call("Target.getTargets").then((r) => setTabs((all) => all.map((x) => r.targetInfos.find((t: any) => t.targetId === x.targetId) ?? x))).catch(() => {});
        } else if (msg.method === "Page.javascriptDialogOpening") {
          // Drawn by Chromium's own window, so it is not in the picture.
          const accept = p.type === "alert" ? (window.alert(p.message), true) : window.confirm(p.message);
          call("Page.handleJavaScriptDialog", { accept }, msg.sessionId).catch(() => {});
        }
      }
    };
    ws.onclose = (e) => {
      for (const w of waiting.values()) w.reject(new Error("disconnected"));
      link.current = null;
      setTabs([]);
      setFrame(false);
      setProblem(e.reason || "The browser disconnected.");
    };
    return () => {
      ws.onclose = null;
      ws.close();
    };
  }, [attempt]);

  // Stay on a tab that exists; one opened by the page (a sign-in popup) is last.
  const shown = tabs.find((t) => t.targetId === current) ?? tabs[tabs.length - 1];
  const target = shown?.targetId;
  useEffect(() => {
    if (!target || !link.current) return;
    const { call } = link.current;
    let left = false;
    let mine: string | null = null;
    setFrame(false);
    setAddress(null);
    (async () => {
      await call("Target.activateTarget", { targetId: target });
      const { sessionId } = await call("Target.attachToTarget", { targetId: target, flatten: true });
      mine = sessionId;
      if (left) return void call("Target.detachFromTarget", { sessionId }).catch(() => {});
      session.current = sessionId;
      await call("Page.enable", {}, sessionId);
      await call("Page.startScreencast", { format: "jpeg", quality: 75, maxWidth: 1600, maxHeight: 1200 }, sessionId);
    })().catch((e) => !left && setProblem(e.message));
    return () => {
      left = true;
      session.current = null;
      if (mine) call("Target.detachFromTarget", { sessionId: mine }).catch(() => {});
    };
  }, [target]);

  const send = (method: string, params: object = {}) => {
    if (session.current) link.current?.call(method, params, session.current).catch(() => {});
  };
  const mouse = (type: string, e: PointerEvent | WheelEvent, more: object = {}) => {
    const box = picture.current?.getBoundingClientRect();
    if (box?.width) send("Input.dispatchMouseEvent", { type, ...toPage({ x: e.clientX, y: e.clientY }, box, size.current), modifiers: modifiers(e), ...more });
  };
  const button = (e: PointerEvent) => ({ button: (["left", "middle", "right"] as const)[e.button] ?? "left", clickCount: Math.max(1, e.detail) });
  const open = (typed: string) => {
    const url = toAddress(typed);
    if (url) send("Page.navigate", { url });
    setAddress(null);
    typing.current?.focus();
  };
  const newTab = () => link.current?.call("Target.createTarget", { url: "about:blank" }).then((t) => setCurrent(t.targetId)).catch(() => {});

  const browser = state.engines.local?.browser;
  return (
    <div className="browser-page">
      <header className="bar">
        <MenuButton />
        <h1>Browser</h1>
        <span className="muted small browser-about">Sign in to a site here and agents can use it, without seeing your password.</span>
      </header>
      {browser?.installed && !browser.tools && (
        <p className="small warn browser-note">Agents can't use it yet: run <code>npm install -g @playwright/mcp</code> on this machine.</p>
      )}
      {problem ? (
        <div className="browser-problem">
          <p>{problem}</p>
          {browser && !browser.installed && <p className="muted small">Install Chromium or Google Chrome on the machine that runs Crew.</p>}
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : (
        <>
          <div className="browser-tabs" role="group" aria-label="Tabs">
            {tabs.map((t) => (
              <span key={t.targetId} className={`browser-tab ${t.targetId === target ? "active" : ""}`}>
                <button className="browser-tab-name" aria-pressed={t.targetId === target} title={t.url} onClick={() => setCurrent(t.targetId)}>{t.title || t.url}</button>
                {tabs.length > 1 && (
                  <button className="btn-icon" aria-label={`Close ${t.title || t.url}`} onClick={() => link.current?.call("Target.closeTarget", { targetId: t.targetId }).catch(() => {})}><Icon d={CLOSE} size={11} /></button>
                )}
              </span>
            ))}
            <button className="btn-icon" aria-label="New tab" onClick={newTab}><Icon d={PLUS} size={14} /></button>
          </div>
          <form className="browser-bar" onSubmit={(e) => { e.preventDefault(); open(address ?? shown?.url ?? ""); }}>
            <button type="button" className="btn-icon" aria-label="Back" onClick={() => send("Runtime.evaluate", { expression: "history.back()" })}><Icon d={BACK} size={15} /></button>
            <button type="button" className="btn-icon" aria-label="Reload" onClick={() => send("Page.reload")}><Icon d={REFRESH} size={14} /></button>
            <input
              aria-label="Address"
              value={address ?? (shown?.url === "about:blank" ? "" : shown?.url ?? "")}
              placeholder="Search or type an address"
              onChange={(e) => setAddress(e.target.value)}
              onFocus={(e) => e.target.select()}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
            />
          </form>
          <div className="browser-screen">
            {!frame && <p className="muted">Starting the browser…</p>}
            <img
              ref={picture}
              alt="The browser's current page"
              hidden={!frame}
              draggable={false}
              onPointerDown={(e) => {
                e.preventDefault();
                typing.current?.focus({ preventScroll: true });
                e.currentTarget.setPointerCapture(e.pointerId);
                mouse("mousePressed", e, button(e));
              }}
              onPointerUp={(e) => mouse("mouseReleased", e, button(e))}
              onPointerMove={(e) => mouse("mouseMoved", e, e.buttons ? { button: "left", buttons: e.buttons } : {})}
              onWheel={(e) => mouse("mouseWheel", e, { deltaX: e.deltaX, deltaY: e.deltaY })}
              onContextMenu={(e) => e.preventDefault()}
            />
            {/* Takes the typing for the page: composed letters, paste and phone keyboards included. */}
            <textarea
              ref={typing}
              className="browser-typing"
              aria-label="Type into the page"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                const event = keyEvent(e);
                if (!event) return;
                e.preventDefault();
                send("Input.dispatchKeyEvent", event);
                send("Input.dispatchKeyEvent", { ...event, type: "keyUp", text: undefined, commands: undefined });
              }}
              onInput={(e) => {
                if ((e.nativeEvent as InputEvent).isComposing) return;
                insert(e.currentTarget);
              }}
              onCompositionEnd={(e) => insert(e.currentTarget)}
            />
          </div>
        </>
      )}
    </div>
  );

  function insert(box: HTMLTextAreaElement) {
    if (box.value) send("Input.insertText", { text: box.value });
    box.value = "";
  }
}
