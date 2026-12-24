import { useEffect, useMemo, useRef, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { WidgetRef } from "@/shared/api";
import { type HostEnv, isNotionPanel, route, toolResult, type WidgetRecord, widgetFrameSource } from "@/shared/lib";

const START_HEIGHT = 180;

export function WidgetFrame({ sessionId, app, actions }: { sessionId: string; app: WidgetRef; actions: Actions }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [near, setNear] = useState(false);
  const [record, setRecord] = useState<WidgetRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(START_HEIGHT);
  const [busy, setBusy] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const notionPanel = isNotionPanel(app);
  const [notionConsent, setNotionConsent] = useState(false);
  const source = useMemo(() => record && (!notionPanel || notionConsent) && widgetFrameSource(record), [record, notionPanel, notionConsent]);

  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let live = true;
    actions.widget(sessionId, app.id).then((r) => {
      if (!live) return;
      if (r.widget) setRecord(r.widget);
      else setError(r.error ?? "The widget did not load.");
    });
    return () => {
      live = false;
    };
  }, [near, sessionId, app.id]);

  useEffect(() => {
    if (!record || !source) return;
    const win = () => frame.current?.contentWindow ?? null;
    const send = (msg: object) => win()?.postMessage({ jsonrpc: "2.0", ...msg }, "*");
    const env = (): HostEnv => ({
      maxWidth: box.current?.clientWidth ?? 600,
      touch: typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches,
      desktop: !!(window as any).__TAURI__,
    });
    let heightNow = START_HEIGHT;
    let active = true;
    let pending = 0;
    let lastCall = Promise.resolve();
    const allowNotionEmbed = notionPanel && notionConsent;
    const limit = allowNotionEmbed ? 3 : 1;
    const onMessage = (e: MessageEvent) => {
      if (!win() || e.source !== win() || e.origin !== "null") return;
      const msg = e.data;
      const step = route(msg, env(), heightNow);
      const id = msg?.id;
      switch (step.kind) {
        case "reply":
          return send({ id, result: step.result });
        case "error":
          return id !== undefined && send({ id, error: { code: step.code, message: step.message } });
        case "initialized":
          send({ method: "ui/notifications/tool-input", params: { arguments: record.input && typeof record.input === "object" ? record.input : {} } });
          send({ method: "ui/notifications/tool-result", params: toolResult(record.result) });
          return;
        case "resize":
          heightNow = step.height;
          return setHeight(step.height);
        case "open":
          window.open(step.url, "_blank", "noopener,noreferrer");
          return send({ id, result: {} });
        case "call": {
          if (pending >= limit) return send({ id, error: { code: -32000, message: "Another call from this widget is still running." } });
          pending++;
          setBusy(true);
          lastCall = lastCall.then(async () => {
            if (!active) return;
            setCallError(null);
            try {
              const r = await actions.widgetCall(sessionId, app.id, step.tool, step.args, allowNotionEmbed);
              if (!active) return;
              if (r.error) throw new Error(r.error);
              send({ id, result: r.result ?? {} });
            } catch (error) {
              if (!active) return;
              const message = error instanceof Error ? error.message : "The widget call failed.";
              setCallError(message);
              send({ id, error: { code: -32000, message } });
            } finally {
              if (--pending === 0 && active) setBusy(false);
            }
          });
          return;
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      active = false;
      window.removeEventListener("message", onMessage);
    };
  }, [record, source, sessionId, app.id, notionPanel, notionConsent]);

  const label = `${app.tool} · ${app.server}`;
  return (
    <div ref={box} className={`widget ${record?.prefersBorder === false ? "widget-bare" : ""}`}>
      {error ? (
        <div className="widget-note muted small">
          {label}: {error}
        </div>
      ) : record && notionPanel && !notionConsent ? (
        <div className="widget-note">
          <button type="button" className="btn" onClick={() => setNotionConsent(true)}>
            Open Notion preview
          </button>
        </div>
      ) : source ? (
        <iframe ref={frame} title={label} className="widget-frame" {...source} referrerPolicy="no-referrer" style={{ height }} />
      ) : (
        <div className="widget-note muted small" style={{ height: START_HEIGHT }}>
          Loading {label}…
        </div>
      )}
      {(busy || callError) && <div className={`widget-status small ${callError ? "bad" : "muted"}`}>{callError ?? `Running ${app.tool}…`}</div>}
    </div>
  );
}
