import { SelectPicker } from "./SelectPicker";
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent } from "react";
import { Icon } from "./App";
import { imageMime } from "./filePreview";
import { linkedImage, type SessionImage } from "./sessionImages";
import type { Artifact } from "./protocol";
import type { ArtifactViewProps } from "./artifactKinds";
import type { Actions } from "./store";

interface ImageSession {
  id: string;
  engine: string;
  images: SessionImage[];
  actions: Actions;
}

export const SessionImages = createContext<ImageSession | null>(null);

type Point = { x: number; y: number };
type Tool = "hand" | "pen" | "arrow" | "box" | "text";
type Mark = { kind: Exclude<Tool, "hand">; color: string; points: Point[]; text?: string };
type Picture = { image?: HTMLImageElement; error?: string };
const marks = {
  hand: ["Pan", "M8 12V6a2 2 0 1 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v9a6 6 0 0 1-6 6h-1c-2 0-4-1-5-3l-4-5a2 2 0 0 1 3-3l1 2"],
  pen: ["Pen", "m4 16 12-12 4 4L8 20H4zM14 6l4 4"],
  arrow: ["Arrow", "M5 19 19 5M10 5h9v9"],
  box: ["Box", "M4 4h16v16H4z"],
  text: ["Text", "M5 5h14M12 5v14m-4 0h8"],
} as const;
const palette = { Red: "--bad-ink", Amber: "--warn-ink", Blue: "--info" } as const;

function usePicture(asset: SessionImage | undefined, initial: { key: string; data: Uint8Array } | undefined, session: ImageSession | null, attempt = 0): Picture {
  const key = asset?.key;
  const identity = `${key ?? ""}:${attempt}`;
  const [state, setState] = useState<{ identity: string; value: Picture }>();
  const sessionId = session?.id;
  const actions = session?.actions;
  const selectedBytes = key === initial?.key ? initial?.data : undefined;
  useEffect(() => {
    if (!asset) return;
    let alive = true;
    let url: string | undefined;
    const image = new Image();
    void (async () => {
      try {
        if ("attachment" in asset) {
          if (!actions || !sessionId) throw new Error("This attachment is unavailable.");
          image.src = await actions.attachmentUrl(sessionId, asset.attachment);
        } else {
          let data = selectedBytes;
          if (!data) {
            if (!actions || !sessionId) throw new Error("This image is unavailable.");
            const reply = await actions.readFile(sessionId, asset.path);
            if ("error" in reply) throw new Error(reply.error);
            data = reply.data;
          }
          if (!alive) return;
          url = URL.createObjectURL(new Blob([data as BlobPart], { type: imageMime(asset.name) ?? "application/octet-stream" }));
          image.src = url;
        }
        await image.decode();
        if (alive) setState({ identity, value: { image } });
      } catch (error) {
        if (alive) setState({ identity, value: { error: error instanceof Error ? error.message : "The image could not be opened." } });
      }
    })();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [identity, sessionId, actions, selectedBytes]);
  return state?.identity === identity ? state.value : {};
}

function Thumbnail({ asset, session, initial }: { asset: SessionImage; session: ImageSession | null; initial?: { key: string; data: Uint8Array } }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const { image } = usePicture(visible ? asset : undefined, initial, session);
  return <span className="image-thumb" ref={frame}>{image && <img src={image.src} alt="" draggable={false} />}</span>;
}

function drawMarks(ctx: CanvasRenderingContext2D, list: Mark[], scale: number) {
  for (const { kind, points, text, color } of list) {
    const first = points[0], last = points[points.length - 1];
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 3 * scale;
    ctx.lineJoin = ctx.lineCap = "round";
    if (kind === "box") {
      ctx.strokeRect(first.x, first.y, last.x - first.x, last.y - first.y);
    } else if (kind === "text") {
      ctx.font = `600 ${16 * scale}px Inter, sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText(text ?? "", first.x, first.y);
    } else {
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
      if (kind === "arrow") {
        const angle = Math.atan2(last.y - first.y, last.x - first.x);
        for (const wing of [-Math.PI / 6, Math.PI / 6]) {
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(last.x - 12 * scale * Math.cos(angle + wing), last.y - 12 * scale * Math.sin(angle + wing));
        }
      }
      ctx.stroke();
    }
  }
}

function inside(point: Point, width: number, height: number) {
  return point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height;
}

function drawPicture(ctx: CanvasRenderingContext2D, image: HTMLImageElement, comparison: HTMLImageElement | undefined, split: number, width: number, height: number) {
  ctx.drawImage(image, 0, 0, width, height);
  if (!comparison) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width * split / 100, height);
  ctx.clip();
  const fit = Math.min(width / comparison.naturalWidth, height / comparison.naturalHeight);
  const w = comparison.naturalWidth * fit, h = comparison.naturalHeight * fit;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(comparison, (width - w) / 2, (height - h) / 2, w, h);
  ctx.restore();
}

export function ImageGallery({ initial: defaultImage, pixels, extra = [] }: { initial?: SessionImage; pixels?: Uint8Array; extra?: SessionImage[] }) {
  const session = useContext(SessionImages);
  const files = [...new Map([...(session?.images ?? []), ...extra, ...(defaultImage ? [defaultImage] : [])].map((entry) => [entry.key, entry])).values()];
  const [selected, setSelected] = useState(defaultImage?.key);
  const active = files.find((entry) => entry.key === selected) ?? files[0];
  const [before, setBefore] = useState<string>();
  const comparison = files.find((entry) => entry.key === before && entry.key !== active?.key);
  const [attempt, setAttempt] = useState(0);
  const initial = defaultImage && pixels ? { key: defaultImage.key, data: pixels } : undefined;
  const a = usePicture(active, initial, session, attempt);
  const b = usePicture(comparison, initial, session, attempt);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState<number | null>(null);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState<Tool>("hand");
  const [color, setColor] = useState<keyof typeof palette>("Red");
  const [label, setLabel] = useState("");
  const [layers, setLayers] = useState<Record<string, Mark[]>>({});
  const [draft, setDraft] = useState<Mark>();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const divider = useRef<number | null>(null);
  const width = a.image?.naturalWidth ?? 1, height = a.image?.naturalHeight ?? 1;
  const fit = Math.min((size.width - 32) / width, (size.height - 32) / height, 1);
  const scale = Math.max(0.01, zoom ?? fit);
  const pos = { x: (size.width - width * scale) / 2 + pan.x, y: (size.height - height * scale) / 2 + pan.y };
  const list = layers[active?.key ?? ""] ?? [];
  const dpr = window.devicePixelRatio || 1;

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, [!!active]);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    if (!a.image) return;
    ctx.translate(pos.x, pos.y);
    ctx.scale(scale, scale);
    drawPicture(ctx, a.image, b.image, split, width, height);
    if (b.image) {
      ctx.fillStyle = getComputedStyle(canvas.current!).getPropertyValue("--ink");
      ctx.fillRect(width * split / 100, 0, 2 / scale, height);
      ctx.beginPath();
      ctx.arc(width * split / 100, height / 2, 9 / scale, 0, 2 * Math.PI);
      ctx.fill();
    }
    drawMarks(ctx, draft ? [...list, draft] : list, Math.max(1, 1 / fit));
  });

  function setMarks(next: Mark[]) {
    if (active) setLayers((old) => ({ ...old, [active.key]: next }));
  }

  function reset(mode: number | null = null) {
    setZoom(mode);
    setPan({ x: 0, y: 0 });
  }

  function zoomBy(factor: number) {
    setZoom(Math.max(0.03, Math.min(6, scale * factor)));
  }

  function select(key: string) {
    setSelected(key);
    setNotice("");
    setError("");
    reset();
  }

  function point(event: PointerEvent<HTMLCanvasElement>): Point {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left - pos.x) / scale, y: (event.clientY - box.top - pos.y) / scale };
  }

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (!a.image || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const origin = point(event);
    if (b.image && inside(origin, width, height) && Math.abs(origin.x - width * split / 100) * scale < 14) {
      divider.current = event.pointerId;
      return;
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size !== 1 || tool === "hand") {
      setDraft(undefined);
      return;
    }
    if (!inside(origin, width, height)) return;
    const ink = getComputedStyle(event.currentTarget).getPropertyValue(palette[color]).trim();
    if (tool === "text") {
      if (label.trim()) setMarks([...list, { kind: tool, color: ink, points: [origin], text: label.trim() }]);
      return;
    }
    setDraft({ kind: tool, color: ink, points: [origin, origin] });
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (divider.current === event.pointerId) {
      setSplit(Math.max(0, Math.min(100, Math.round(point(event).x / width * 100))));
      return;
    }
    const old = pointers.current.get(event.pointerId);
    if (!old) return;
    const next = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, next);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const distance = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
      if (distance(old) > 0) zoomBy(distance(next) / distance(old));
    } else if (tool === "hand") {
      setPan((value) => ({ x: value.x + next.x - old.x, y: value.y + next.y - old.y }));
    } else if (draft) {
      const target = point(event);
      const end = { x: Math.max(0, Math.min(width, target.x)), y: Math.max(0, Math.min(height, target.y)) };
      setDraft({ ...draft, points: draft.kind === "pen" ? [...draft.points, end] : [draft.points[0], end] });
    }
  }

  function end(pointer: number, keep: boolean) {
    if (divider.current === pointer) divider.current = null;
    pointers.current.delete(pointer);
    if (keep && draft) setMarks([...list, draft]);
    setDraft(undefined);
  }

  async function send() {
    if (!a.image || !session || !list.length || sending) return;
    setSending(true);
    setError("");
    try {
      const output = document.createElement("canvas");
      const shrink = Math.min(1, 4096 / Math.max(width, height));
      output.width = Math.max(1, Math.round(width * shrink));
      output.height = Math.max(1, Math.round(height * shrink));
      const ctx = output.getContext("2d");
      if (!ctx) throw new Error("The marked image could not be prepared.");
      ctx.scale(shrink, shrink);
      drawPicture(ctx, a.image, b.image, split, width, height);
      drawMarks(ctx, list, Math.max(1, 1 / fit));
      const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("The marked image could not be encoded.");
      const name = active?.name.replace(/\.[^.]+$/, "") || "image";
      const attachment = await session.actions.upload(new File([blob], `${name}-markup.png`, { type: "image/png" }), { sessionId: session.id });
      session.actions.send(session.id, note.trim() || `Review my markup on ${active?.name ?? "this image"}.`, [attachment.id]);
      setNotice("Marked image sent.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The marked image could not be sent.");
    } finally {
      setSending(false);
    }
  }

  if (!active) return <p className="artifact-state muted">No images in this session.</p>;
  return (
    <section className="image-gallery" aria-label="Session images">
      <div className="image-bar">
        <strong title={active.name}>{active.name}</strong>
        <div className="image-zoom" role="group" aria-label="Image zoom">
          <button type="button" className="btn-icon" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>−</button>
          <button type="button" className="btn-text" aria-pressed={zoom === null} onClick={() => reset()}>Fit</button>
          <button type="button" className="btn-text" aria-pressed={zoom === 1} onClick={() => reset(1)}>1:1</button>
          <button type="button" className="btn-icon" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</button>
        </div>
        <output className="small muted">{Math.round(scale * 100)}%</output>
        <button className="btn btn-small" type="button" disabled={files.length < 2} aria-pressed={!!comparison}
          onClick={() => setBefore(comparison ? undefined : files.find((item) => item.key !== active.key)?.key)}>Compare</button>
      </div>
      {comparison && <div className="image-compare">
        <SelectPicker
          label="Compare with"
          value={before}
          onChange={setBefore}
          options={files.filter((item) => item.key !== active.key).map((item) => ({ value: item.key, label: item.name }))}
        />
        <input type="range" min="0" max="100" step="1" value={split} onChange={(event) => setSplit(Number(event.target.value))} aria-label="Compare divider" />
      </div>}
      <div ref={frame} className={`image-stage image-tool-${tool}`}>
        <canvas ref={canvas} width={Math.round(size.width * dpr)} height={Math.round(size.height * dpr)}
          role="img" aria-label={comparison ? `${comparison.name} compared with ${active.name}` : active.name}
          onPointerDown={start} onPointerMove={move} onPointerUp={(event) => end(event.pointerId, true)}
          onPointerCancel={(event) => end(event.pointerId, false)}
        />
        {(a.error || b.error) ? (
          <div className="image-stage-state" role="alert">
            <p>{a.error || b.error}</p>
            <button className="btn btn-small" type="button" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
          </div>
        ) : !a.image && <p className="image-stage-state muted" role="status">Opening image…</p>}
      </div>
      <div className="image-filmstrip" aria-label="Images in this session">
        {files.map((item) => <button type="button" className="btn image-tile" key={item.key} aria-pressed={item.key === active.key}
          aria-label={`View ${item.name}`} onClick={() => select(item.key)}>
          <Thumbnail asset={item} session={session} initial={initial} />
          <span title={item.name}>{item.name}</span>
          <small>{item.key === comparison?.key ? "Comparing" : "attachment" in item ? "Attached" : "Session file"}</small>
        </button>)}
      </div>
      <div className="image-markup" role="group" aria-label="Markup">
        {Object.entries(marks).map(([mode, [name, path]]) => <button type="button" key={mode} className="btn-icon" aria-label={name} title={name} aria-pressed={mode === tool}
          onClick={() => setTool(mode as Tool)}><Icon d={path} size={18} /></button>)}
        {Object.keys(palette).map((hue) => <button type="button" key={hue} className={`btn-icon image-swatch image-swatch-${hue.toLowerCase()}`}
          aria-label={hue} title={hue} aria-pressed={color === hue} onClick={() => setColor(hue as keyof typeof palette)} />)}
        <button className="btn-text" type="button" disabled={!list.length} onClick={() => setMarks(list.slice(0, -1))}>Undo</button>
        <button className="btn-text" type="button" disabled={!list.length} onClick={() => setMarks([])}>Clear</button>
        {tool === "text" && <input aria-label="Markup text" placeholder="Text to place" value={label} onChange={(event) => setLabel(event.target.value)} maxLength={120} />}
      </div>
      {session && (
        <div className="image-send">
          <input aria-label={`Note for ${session.engine}`} placeholder={`Note for ${session.engine}`} value={note} onChange={(event) => setNote(event.target.value)} />
          <button className="btn-primary" type="button" disabled={!list.length || !a.image || sending} onClick={() => void send()}>
            {sending ? "Sending…" : `Send to ${session.engine} with markup`}
          </button>
        </div>
      )}
      {notice && <p className="image-feedback muted" role="status">{notice}</p>}
      {error && <p className="image-feedback bad" role="alert">{error}</p>}
    </section>
  );
}

function artifactImages(artifact: Artifact) {
  const paths = artifact.data.paths;
  return Array.isArray(paths) ? paths.flatMap((path) => typeof path === "string" ? linkedImage(path) ?? [] : []) : [];
}

export function ImagesCard({ artifact }: { artifact: Artifact }) {
  const session = useContext(SessionImages);
  const paths = artifactImages(artifact);
  return paths.length ? <div className="image-card-strip">{paths.slice(0, 4).map((asset) => <Thumbnail key={asset.key} asset={asset} session={session} />)}</div> : null;
}

export function ImagesView({ artifact }: ArtifactViewProps) {
  const paths = artifactImages(artifact);
  return <ImageGallery initial={paths[0]} extra={paths} />;
}
