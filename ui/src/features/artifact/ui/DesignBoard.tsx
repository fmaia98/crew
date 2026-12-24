import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Camera, cameraTransform, keyCamera, panCamera, START_CAMERA, wheelCamera, zoomCamera } from "@/shared/lib";

export function Board({ children }: { children: ReactNode }) {
  const [camera, setCamera] = useState<Camera>(START_CAMERA);
  const [panning, setPanning] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; from: { x: number; y: number }; camera: Camera; moved: boolean } | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const swallow = useRef(0);

  const middle = () => ({ x: (board.current?.clientWidth ?? 0) / 2, y: (board.current?.clientHeight ?? 0) / 2 });
  const zoomBy = (factor: number) => setCamera((now) => zoomCamera(now, middle(), factor));

  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const local = (event: { clientX: number; clientY: number }) => {
      const box = el.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = local(event);
      setCamera((now) => wheelCamera(now, at, event));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    let gesture = 0;
    const start = () => {
      gesture = 1;
    };
    const change = (event: Event) => {
      const scale = (event as Event & { scale?: number }).scale;
      if (!scale || !gesture) return;
      event.preventDefault();
      const at = local(event as Event & { clientX: number; clientY: number });
      setCamera((now) => zoomCamera(now, at, scale / gesture));
      gesture = scale;
    };
    el.addEventListener("gesturestart", start);
    el.addEventListener("gesturechange", change);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", start);
      el.removeEventListener("gesturechange", change);
    };
  }, []);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as Element).closest(".design-zoom, textarea, input, select, button, a")) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size > 1) {
      const [a, b] = [...fingers.current.values()];
      drag.current = null;
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
      setPanning(false);
      return;
    }
    drag.current = { id: event.pointerId, from: { x: event.clientX, y: event.clientY }, camera, moved: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size > 1) {
      const [a, b] = [...fingers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const box = event.currentTarget.getBoundingClientRect();
      const at = { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top };
      const last = pinch.current;
      pinch.current = distance;
      if (last) setCamera((now) => zoomCamera(now, at, distance / last));
      return;
    }
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.from.x;
    const dy = event.clientY - active.from.y;
    if (!active.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      active.moved = true;
      setPanning(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
    }
    setCamera(panCamera(active.camera, dx, dy));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(event.pointerId);
    if (fingers.current.size < 2) pinch.current = null;
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
    if (active.moved) swallow.current = Date.now() + 400;
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const next = keyCamera(camera, event.key, middle());
    if (!next) return;
    event.preventDefault();
    setCamera(next);
  };

  return (
    <div
      ref={board}
      className={`design-board ${panning ? "panning" : ""}`}
      role="group"
      aria-label="Design frames board"
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={key}
      onClickCapture={(event) => {
        if (Date.now() >= swallow.current) return;
        swallow.current = 0;
        if ((event.target as Element).closest(".design-zoom")) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="design-board-canvas" style={{ transform: cameraTransform(camera) }}>
        {children}
      </div>
      <div className="design-zoom" role="toolbar" aria-label="Board zoom">
        <button type="button" className="btn btn-small" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>
          −
        </button>
        <button type="button" className="btn btn-small design-board-zoom" aria-label="Reset zoom" onClick={() => setCamera(START_CAMERA)}>
          {Math.round(camera.scale * 100)}%
        </button>
        <button type="button" className="btn btn-small" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
          +
        </button>
      </div>
    </div>
  );
}
