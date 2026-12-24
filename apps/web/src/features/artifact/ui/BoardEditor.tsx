import { type PointerEvent as ReactPointerEvent, useLayoutEffect, useRef, useState } from "react";
import { type Board, BoardDrawing, type BoardLayout, type BoardPoint, excalidrawScene } from "@/entities/board";
import { saveFile } from "@/shared/lib";
import type { ArtifactViewProps } from "../model/types";

type Camera = BoardPoint & { scale: number };
type Drag = { mode: "node"; id: string; start: BoardPoint } | { mode: "pan" } | { mode: "stroke"; points: BoardPoint[] } | { mode: "note"; start: BoardPoint };

const ZERO = { x: 0, y: 0 };
const delta = (point: BoardPoint, from: BoardPoint) => ({ x: point.x - from.x, y: point.y - from.y });
const midpoint = (a: BoardPoint, b: BoardPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: BoardPoint, b: BoardPoint) => Math.hypot(a.x - b.x, a.y - b.y);

function zoom(camera: Camera, from: BoardPoint, to: BoardPoint, factor: number, minScale: number): Camera {
  const scale = Math.max(minScale, Math.min(4, camera.scale * factor));
  return { x: camera.x + from.x / camera.scale - to.x / scale, y: camera.y + from.y / camera.scale - to.y / scale, scale };
}

export function BoardEditor({
  board,
  layout,
  artifact,
  edit,
  actions,
  readOnly,
  changes,
}: {
  board: Board;
  layout: BoardLayout;
  artifact: ArtifactViewProps["artifact"];
  edit: ArtifactViewProps["edit"];
  actions: ArtifactViewProps["actions"];
  readOnly?: boolean;
  changes?: ReadonlyMap<string, "added" | "changed">;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [camera, setCamera] = useState<Camera>();
  const [style, setStyle] = useState<"sketch" | "clean">("sketch");
  const [tool, setTool] = useState<"select" | "pan" | "draw" | "note">("select");
  const [selection, select] = useState<string>();
  const [offset, setOffset] = useState<BoardPoint>();
  const [draftStroke, setDraftStroke] = useState<BoardPoint[]>();
  const [noteAt, setNoteAt] = useState<BoardPoint>();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [ask, setAsk] = useState("");
  const pointers = useRef(new Map<number, BoardPoint>());
  const drag = useRef<Drag | undefined>(undefined);
  const selected = layout.nodes.find((item) => item.node.id === selection);
  const bounds = layout.bounds;

  useLayoutEffect(() => {
    const element = surface.current!;
    const measure = () => setSize({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = Math.min(1, size.width / bounds.width, size.height / bounds.height);
  const initial: Camera = {
    x: bounds.x + (bounds.width - size.width / scale) / 2,
    y: bounds.y + (bounds.height - size.height / scale) / 2,
    scale,
  };
  const minScale = Math.min(0.2, scale);
  const view = camera ?? initial;
  const local = (event: ReactPointerEvent): BoardPoint => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.x, y: event.clientY - box.y };
  };
  const world = (point: BoardPoint): BoardPoint => ({
    x: Math.round(view.x + point.x / view.scale),
    y: Math.round(view.y + point.y / view.scale),
  });

  async function save(data: Record<string, unknown>, change: string) {
    setSaving(true);
    try {
      return !(await edit({ data }, { change })).error;
    } finally {
      setSaving(false);
    }
  }

  function start(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const point = local(event);
    pointers.current.set(event.pointerId, point);
    event.currentTarget.setPointerCapture(event.pointerId);
    setCamera(view);
    if (pointers.current.size > 1) {
      drag.current = undefined;
      setOffset(undefined);
      setDraftStroke(undefined);
      return;
    }
    if (!readOnly && !saving && tool === "draw") {
      drag.current = { mode: "stroke", points: [world(point)] };
      return;
    }
    if (!readOnly && !saving && tool === "note") {
      drag.current = { mode: "note", start: point };
      return;
    }
    const id = (event.target as Element).closest("[data-node-id]")?.getAttribute("data-node-id");
    if (id && tool !== "pan") {
      select(id);
      setAsk("");
      drag.current = readOnly || saving ? undefined : { mode: "node", id, start: point };
      return;
    }
    select(undefined);
    setAsk("");
    drag.current = { mode: "pan" };
  }

  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const active = pointers.current;
    const before = active.get(event.pointerId);
    if (!before) return;
    const after = local(event);
    active.set(event.pointerId, after);
    if (active.size > 1) {
      const other = [...active].find(([id]) => id !== event.pointerId)![1];
      const previousGap = distance(before, other);
      if (previousGap > 0) {
        const from = midpoint(before, other);
        const to = midpoint(after, other);
        setCamera((current) => zoom(current ?? view, from, to, distance(after, other) / previousGap, minScale));
      }
      return;
    }
    const gesture = drag.current;
    if (gesture?.mode === "pan") {
      const shift = delta(after, before);
      setCamera((current) => zoom(current ?? view, ZERO, shift, 1, minScale));
    } else if (gesture?.mode === "node") {
      const shift = delta(after, gesture.start);
      setOffset({ x: shift.x / view.scale, y: shift.y / view.scale });
    } else if (gesture?.mode === "stroke") {
      const point = world(after);
      if (distance(point, gesture.points.at(-1)!) < 2) return;
      if (gesture.points.length >= 200) {
        gesture.points = gesture.points.filter((_, i) => i % 2 === 0);
      }
      gesture.points.push(point);
      setDraftStroke([...gesture.points]);
    }
  }

  function end(event: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    const gesture = drag.current;
    drag.current = undefined;
    setOffset(undefined);
    setDraftStroke(undefined);
    if (event.type !== "pointerup" || readOnly || saving || !gesture) return;
    const point = local(event);
    if (gesture.mode === "stroke" && gesture.points.length > 1) {
      void save({ strokes: [...(board.strokes ?? []), { points: gesture.points }] }, "drew on the board");
    } else if (gesture.mode === "node" && distance(point, gesture.start) >= 4) {
      const node = layout.nodes.find((item) => item.node.id === gesture.id);
      if (!node) return;
      const shift = delta(point, gesture.start);
      const position = { id: gesture.id, x: Math.round(node.x + shift.x / view.scale), y: Math.round(node.y + shift.y / view.scale) };
      void save({ positions: [...(board.positions ?? []).filter((pin) => pin.id !== gesture.id), position] }, `moved ${node.node.label}`);
    } else if (gesture.mode === "note" && distance(point, gesture.start) < 6) {
      setNoteAt(world(point));
    }
  }

  function changeZoom(factor: number) {
    const center = { x: size.width / 2, y: size.height / 2 };
    setCamera(zoom(view, center, center, factor, minScale));
  }

  async function addNote() {
    const label = note.trim();
    if (!label || !noteAt) return;
    const id = `note-${crypto.randomUUID()}`;
    if (
      await save(
        {
          nodes: [...board.nodes, { id, label, kind: "note" }],
          positions: [...(board.positions ?? []), { ...noteAt, id }],
        },
        `added note ${label}`,
      )
    ) {
      setNote("");
      setNoteAt(undefined);
      setTool("select");
      select(id);
    }
  }

  return (
    <>
      <div className="board-tools" role="toolbar" aria-label="Board tools">
        <button className="btn btn-small" type="button" aria-pressed={style === "sketch"} onClick={() => setStyle("sketch")}>
          Sketch
        </button>
        <button className="btn btn-small" type="button" aria-pressed={style === "clean"} onClick={() => setStyle("clean")}>
          Clean
        </button>
        {(["select", "pan", "draw", "note"] as const).map((mode) => (
          <button
            key={mode}
            className="btn btn-small board-mode"
            type="button"
            aria-pressed={tool === mode}
            disabled={(saving || readOnly) && (mode === "draw" || mode === "note")}
            onClick={() => {
              setTool(mode);
              setNoteAt(undefined);
            }}
          >
            {mode === "note" ? "Sticky note" : mode}
          </button>
        ))}
        <button className="btn btn-small" type="button" aria-label="Zoom out" onClick={() => changeZoom(0.8)}>
          −
        </button>
        <button className="btn btn-small" type="button" aria-label="Reset zoom" onClick={() => setCamera(undefined)}>
          {Math.round(view.scale * 100)}%
        </button>
        <button className="btn btn-small" type="button" aria-label="Zoom in" onClick={() => changeZoom(1.25)}>
          +
        </button>
        <button
          className="btn btn-small"
          type="button"
          onClick={(event) => {
            const name = artifact.title.replace(/[\\/:*?"<>|]/g, "-").trim() || "Board";
            const colors = getComputedStyle(event.currentTarget);
            const scene = excalidrawScene(board, layout, style, {
              ink: colors.getPropertyValue("--board-export-ink").trim(),
              paper: colors.getPropertyValue("--board-export-paper").trim(),
              noteFill: colors.getPropertyValue("--board-export-note").trim(),
            });
            const data = new TextEncoder().encode(JSON.stringify(scene, null, 2));
            saveFile(`${name}.excalidraw`, data);
          }}
        >
          Export Excalidraw
        </button>
      </div>
      <div
        ref={surface}
        className="board-surface"
        data-tool={tool}
        role="region"
        aria-label="Architecture diagram"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <BoardDrawing
          layout={layout}
          title={artifact.title}
          style={style}
          selection={selection}
          offset={offset}
          strokes={board.strokes}
          draftStroke={draftStroke}
          onSelect={(id) => {
            select(id);
            setAsk("");
          }}
          changes={changes}
          viewport={{ x: view.x, y: view.y, width: size.width / view.scale, height: size.height / view.scale }}
        />
        {!layout.nodes.length && <p className="board-empty">This board is empty.</p>}
      </div>
      {noteAt && !readOnly && (
        <form
          className="board-selection"
          onSubmit={(event) => {
            event.preventDefault();
            void addNote();
          }}
        >
          <input autoFocus className="field" maxLength={160} aria-label="Sticky note text" value={note} onChange={(event) => setNote(event.target.value)} />
          <button className="btn btn-small" type="submit" disabled={saving || !note.trim()}>
            Add note
          </button>
          <button className="btn btn-small" type="button" onClick={() => setNoteAt(undefined)}>
            Cancel
          </button>
        </form>
      )}
      {selected && !noteAt && !readOnly && (
        <div className="board-selection">
          <strong>{selected.node.label}</strong>
          <button className="btn btn-small" type="button" onClick={() => setAsk(`Tell me about ${selected.node.label} on ${artifact.title}.`)}>
            Ask the agent about this
          </button>
          {ask && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!ask.trim()) return;
                const context = JSON.stringify({ board: artifact.id, node: selected.node.id });
                actions.send(artifact.sessionId, `${ask.trim()}\n\nBoard selection: ${context}`);
                setAsk("");
              }}
            >
              <input autoFocus className="field" aria-label="Question about selected node" value={ask} onChange={(event) => setAsk(event.target.value)} />
              <button className="btn btn-small" type="submit" disabled={!ask.trim()}>
                Send question
              </button>
            </form>
          )}
        </div>
      )}
    </>
  );
}
