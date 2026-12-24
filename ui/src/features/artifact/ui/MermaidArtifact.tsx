import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { boardGraphFromMermaid } from "@/entities/board";
import { loadRenderer, MermaidRenderError, renderMermaid } from "@/entities/message";
import type { Artifact } from "@/shared/api";
import { mermaidLimits } from "@/shared/config";
import type { ArtifactViewProps } from "../model/types";

const sourceOf = (artifact: Artifact) => (typeof artifact.data.source === "string" ? artifact.data.source : "");
type Preview = Awaited<ReturnType<typeof renderMermaid>>;
type Point = { x: number; y: number };

function parseError(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  return { detail: detail.split("\n")[0], line: error instanceof MermaidRenderError && error.line > 0 ? error.line : undefined };
}

function usePreview(source: string) {
  const [last, setLast] = useState<Preview>();
  const [state, setState] = useState<{ source: string; error?: ReturnType<typeof parseError> }>();
  const activeUrl = useRef<string>();
  useEffect(
    () => () => {
      if (activeUrl.current) URL.revokeObjectURL(activeUrl.current);
    },
    [],
  );
  useEffect(() => {
    if (!source.trim()) return;
    let current = true;
    const timer = setTimeout(() => {
      void renderMermaid(source).then(
        (preview) => {
          if (!current) {
            URL.revokeObjectURL(preview.url);
            return;
          }
          if (activeUrl.current) URL.revokeObjectURL(activeUrl.current);
          activeUrl.current = preview.url;
          setLast(preview);
          setState({ source });
        },
        (error) => {
          if (current) setState({ source, error: parseError(error) });
        },
      );
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [source]);
  return { preview: last, error: state?.source === source ? state.error : undefined, pending: !!source.trim() && state?.source !== source };
}

export function MermaidCard({ artifact }: { artifact: Artifact }) {
  const source = sourceOf(artifact);
  const { preview } = usePreview(source);
  return preview ? (
    <img className="mermaid-artifact-thumbnail" src={preview.url} alt="Mermaid diagram" />
  ) : source ? (
    <pre className="artifact-preview-text">{source}</pre>
  ) : null;
}

function DiagramStage({ preview, dimmed }: { preview?: Preview; dimmed: boolean }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const pointers = useRef(new Map<number, Point>());
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const fit = preview && size.width > 24 && size.height > 36 ? Math.min(1, (size.width - 24) / preview.width, (size.height - 36) / preview.height) : 1;
  const maxZoom = Math.max(6, 1 / fit);

  function zoomBy(factor: number) {
    setZoom((current) => Math.max(0.25, Math.min(maxZoom, current * factor)));
  }

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = stage.current;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    element?.addEventListener("wheel", wheel, { passive: false });
    return () => element?.removeEventListener("wheel", wheel);
  }, [maxZoom]);

  function move(event: PointerEvent<HTMLDivElement>) {
    const old = pointers.current.get(event.pointerId);
    if (!old) return;
    const next = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, next);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const distance = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
      if (distance(old) > 0) zoomBy(distance(next) / distance(old));
    } else {
      setPan((value) => ({ x: value.x + next.x - old.x, y: value.y + next.y - old.y }));
    }
  }

  return (
    <div className="mermaid-stage">
      <div
        className="mermaid-stage-area"
        ref={stage}
        onPointerDown={(event) => {
          if (!preview || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={move}
        onPointerUp={(event) => pointers.current.delete(event.pointerId)}
        onPointerCancel={(event) => pointers.current.delete(event.pointerId)}
      >
        {preview && (
          <img
            src={preview.url}
            alt="Mermaid diagram"
            width={preview.width * fit}
            height={preview.height * fit}
            draggable={false}
            className={dimmed ? "mermaid-last-good" : undefined}
            style={{ "--mermaid-x": `${pan.x}px`, "--mermaid-y": `${pan.y}px`, "--mermaid-zoom": zoom } as CSSProperties}
          />
        )}
      </div>
      <div className="mermaid-stage-controls" role="group" aria-label="Diagram zoom">
        <button className="btn-icon" type="button" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
          −
        </button>
        <button
          className="btn-text"
          type="button"
          aria-label="Reset diagram zoom"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button className="btn-icon" type="button" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
          +
        </button>
      </div>
    </div>
  );
}

export function MermaidView({ artifact, actions, edit, openArtifact }: ArtifactViewProps) {
  const saved = sourceOf(artifact);
  const [draft, setDraft] = useState<string>();
  const source = draft ?? saved;
  const [mode, setMode] = useState<"Diagram" | "Source" | "Split">(() => (matchMedia("(max-width: 700px)").matches ? "Diagram" : "Split"));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const { preview, error, pending } = usePreview(source);
  const lines = source.split("\n");
  const selectedError = error?.line;
  const canConvert = !!source.trim() && !error && !pending && !!preview && ["flowchart", "sequence", "state"].includes(preview.diagramType);

  useEffect(() => {
    if (draft === saved) setDraft(undefined);
  }, [draft, saved]);

  function jumpToError() {
    setMode("Source");
    requestAnimationFrame(() => {
      const editor = textarea.current;
      if (!editor) return;
      editor.focus();
      if (!selectedError || selectedError > lines.length) return;
      const start = lines.slice(0, selectedError - 1).join("\n").length + (selectedError > 1 ? 1 : 0);
      editor.setSelectionRange(start, start + lines[selectedError - 1].length);
      editor.scrollTop = Math.max(0, selectedError - 4) * parseFloat(getComputedStyle(editor).lineHeight);
      if (gutter.current) gutter.current.scrollTop = editor.scrollTop;
    });
  }

  async function save() {
    setBusy(true);
    await edit({ data: { source } }, { change: "updated the Mermaid source" });
    setBusy(false);
  }

  async function convert() {
    setBusy(true);
    setNotice("");
    try {
      const { parse } = await loadRenderer();
      const result = await actions.mermaidBoard(artifact, boardGraphFromMermaid(parse(source, mermaidLimits)));
      if (result.id) openArtifact(result.id);
      else setNotice(result.error ?? "The board could not be created.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The diagram could not be converted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mermaid-artifact">
      <div className="mermaid-artifact-tools">
        <div className="mermaid-modes" role="group" aria-label="Mermaid view">
          {(["Diagram", "Source", "Split"] as const).map((value) => (
            <button className="btn-text" type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>
              {value}
            </button>
          ))}
        </div>
        <button className="btn btn-small" type="button" disabled={busy || !canConvert} onClick={() => void convert()}>
          Open as board
        </button>
        <button className="btn btn-small" type="button" disabled={busy || source === saved} onClick={() => void save()}>
          Save
        </button>
      </div>
      {error ? (
        <div className="mermaid-parse-error" role="alert">
          <p>
            <strong>{selectedError ? `Parse error on line ${selectedError}.` : "Could not render diagram."}</strong>
            {preview && " Showing the last valid diagram."}
          </p>
          <button className="btn-text" type="button" onClick={jumpToError}>
            Show source
          </button>
          <button
            className="btn-text"
            type="button"
            onClick={() => actions.send(artifact.sessionId, `Fix the Mermaid diagram “${artifact.title}”. ${error.detail}\n\n${source}`)}
          >
            Ask agent to fix
          </button>
        </div>
      ) : !source.trim() ? (
        <p className="artifact-state muted">Empty Mermaid diagram.</p>
      ) : pending && !preview ? (
        <p className="artifact-state muted" role="status">
          Drawing diagram…
        </p>
      ) : null}
      {notice && (
        <p className="artifact-state bad" role="alert">
          {notice}
        </p>
      )}
      <div className={`mermaid-panes mermaid-panes-${mode.toLowerCase()}`}>
        {mode !== "Source" && <DiagramStage preview={preview} dimmed={!!error} />}
        {mode !== "Diagram" && (
          <div className="mermaid-source">
            <div className="mermaid-gutter" ref={gutter} aria-hidden="true">
              {lines.map((_, index) => (
                <div key={index} className={selectedError === index + 1 ? "mermaid-error-line" : undefined}>
                  {index + 1}
                </div>
              ))}
            </div>
            <textarea
              aria-label="Mermaid source"
              aria-invalid={!!error}
              spellCheck={false}
              wrap="off"
              ref={textarea}
              value={source}
              onChange={(event) => setDraft(event.target.value)}
              onScroll={(event) => {
                if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
