// The computer the agents share, live: its screen over VNC (yardd's
// computer.rs). Watching changes nothing; taking control keeps the agents out
// until it is given back, so a password typed here is seen by nobody.
import { useEffect, useRef, useState } from "react";
import { MenuButton } from "./App";
import { keysyms } from "./keysyms";
import { screenUrl, type State } from "./store";

export function ComputerPage({ state }: { state: State }) {
  const [control, setControl] = useState(false);
  const [phase, setPhase] = useState<"connecting" | "on" | "off">("connecting");
  const [reason, setReason] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState("");
  const screen = useRef<HTMLDivElement>(null);
  const link = useRef<any>(null);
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

  const send = () => {
    for (const key of keysyms(text)) link.current?.sendKey(key, null);
    setText("");
    link.current?.focus();
  };

  return (
    <div className="computer-page">
      <header className="bar">
        <MenuButton />
        <h1>Computer</h1>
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
        <form className="computer-type" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input aria-label="Text to type on the computer" placeholder="Or paste text here to type it there" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <button className="btn" type="submit" disabled={!text}>Type it</button>
        </form>
      )}
    </div>
  );
}
