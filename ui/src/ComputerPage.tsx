// The computer the agents share, live: its screen over VNC (yardd's
// computer.rs). Watching changes nothing; taking control keeps the agents out
// until it is given back, so a password typed here is seen by nobody.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MenuButton } from "./App";
import { isPaste, keysyms, MODIFIERS } from "./keysyms";
import { screenUrl, type State } from "./store";

export function ComputerPage({ state }: { state: State }) {
  return <ComputerView state={state} title={<><MenuButton /><h1>Computer</h1></>} />;
}

/** The screen and who has it: the whole page under its title, or a tab of a
 *  conversation's workspace. Leaving either gives control back. */
export function ComputerView({ state, title }: { state: State; title?: ReactNode }) {
  const [control, setControl] = useState(false);
  const [phase, setPhase] = useState<"connecting" | "on" | "off">("connecting");
  const [reason, setReason] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState("");
  const screen = useRef<HTMLDivElement>(null);
  const link = useRef<any>(null);
  const pasted = useRef<HTMLTextAreaElement>(null);
  const missing = state.engines.local?.computer?.missing ?? [];

  useEffect(() => {
    const box = screen.current;
    if (!box) return;
    setPhase("connecting");
    let left = false;
    let rfb: any = null;
    let socket: WebSocket | null = null;
    // Loaded with the page: noVNC needs a browser as soon as it is read.
    import("@novnc/novnc").then((m) => show(m.default)).catch((e) => { if (!left) { setReason(String(e)); setPhase("off"); } });
    const show = (RFB: any) => {
      if (left) return;
      // Our own socket: noVNC does not say why one was closed.
      socket = new WebSocket(screenUrl(control));
      socket.addEventListener("close", (e) => !left && setReason(e.reason));
      link.current = rfb = new RFB(box, socket, { shared: true });
      rfb.viewOnly = !control;
      rfb.scaleViewport = true;
      rfb.background = "transparent";
      rfb.addEventListener("connect", () => {
        setPhase("on");
        if (control) rfb.focus();
      });
      rfb.addEventListener("securityfailure", (e: any) => !left && setReason(e.detail?.reason ?? ""));
      rfb.addEventListener("disconnect", () => {
        if (left) return;
        setPhase("off");
        setControl(false);
      });
    };
    return () => {
      left = true;
      link.current = null;
      rfb?.disconnect();
      socket?.close();
    };
  }, [control, attempt]);

  // Typed, not put on that computer's clipboard, where an agent could read a
  // password after control is given back. It also works in its terminal.
  const type = (words: string) => {
    for (const key of keysyms(words)) link.current?.sendKey(key, null);
    link.current?.focus();
  };
  // noVNC takes every key, so the browser would never paste: move the focus to
  // a text box first, and the browser pastes this device's clipboard there.
  useEffect(() => {
    const box = screen.current;
    if (!control || !box) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isPaste(e, /Mac|iPhone|iPad/.test(navigator.platform))) return;
      e.stopPropagation();
      if (e.repeat) return e.preventDefault();
      // Cmd or Ctrl is still down over there and would turn the text into shortcuts.
      for (const [key, code] of MODIFIERS) link.current?.sendKey(key, code, false);
      pasted.current?.focus();
    };
    box.addEventListener("keydown", onKey, true);
    return () => box.removeEventListener("keydown", onKey, true);
  }, [control]);

  return (
    <div className="computer-page">
      <header className={title ? "bar" : "computer-strip"}>
        {title}
        <span className="muted small computer-about">
          {control && phase === "on" ? "You're in control. Agents can't see or use it until you give it back." : "Your agents' computer. Take control to sign in to a site for them."}
        </span>
        <span className="spacer" />
        {phase === "on" && (
          <button className={control ? "btn" : "btn-primary"} onClick={() => { setPhase("connecting"); setControl(!control); }}>{control ? "Give back" : "Take control"}</button>
        )}
      </header>
      {phase === "off" && (
        <div className="computer-problem">
          <p>{reason || "The computer disconnected."}</p>
          {missing.length > 0 && <p className="muted small">Missing on the machine that runs Crew: {missing.join(", ")}. The Docker image has them all.</p>}
          <button className="btn" onClick={() => { setReason(""); setAttempt((n) => n + 1); }}>Try again</button>
        </div>
      )}
      {phase === "connecting" && <p className="muted computer-starting">Starting the computer…</p>}
      <div ref={screen} className={`computer-screen ${control ? "in-control" : ""}`} hidden={phase === "off"} />
      {control && phase === "on" && (
        // For a phone's keyboard, a password manager, and letters the remote keyboard lacks.
        <form className="computer-type" onSubmit={(e) => { e.preventDefault(); type(text); setText(""); }}>
          <textarea ref={pasted} className="computer-paste" aria-hidden="true" tabIndex={-1} onPaste={(e) => { e.preventDefault(); type(e.clipboardData.getData("text/plain")); }} />
          <input aria-label="Text to type on the computer" placeholder="Or paste text here to type it there" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <button className="btn" type="submit" disabled={!text}>Type it</button>
        </form>
      )}
    </div>
  );
}
