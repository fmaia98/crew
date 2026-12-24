import { useEffect, useMemo, useRef, useState } from "react";
import { FileLinks, Markdown, MermaidDiagram } from "@/entities/message/@x/file";
import {
  decodeText,
  delimiterFor,
  describe,
  frameDocument,
  humanSize,
  PREVIEW_MAX_BYTES,
  type PreviewKind,
  parseDelimited,
  TEXT_LINE_LIMIT,
  tableView,
} from "@/shared/lib";
import { linkedImage } from "../lib/sessionImages";
import { ImageGallery } from "./ImageGallery";
import { MarkdownEditor } from "./MarkdownEditor";

export function FileMeta({ file, kind }: { file: { name: string; data: Uint8Array }; kind: PreviewKind }) {
  const detail = useMemo(() => {
    const text = kind === "table" || kind === "html" || kind === "diagram" || kind === "text" ? (decodeText(file.data) ?? "") : "";
    if (kind === "table") {
      const rows = parseDelimited(text, delimiterFor(file.name, text));
      const view = tableView(rows);
      return { rows: view.total, columns: view.columns };
    }
    if (kind === "html" || kind === "diagram" || kind === "text") return { lines: text.split("\n").length - (text.endsWith("\n") ? 1 : 0) };
    return {};
  }, [file, kind]);
  return (
    <p className="file-meta">
      {describe(file.name, kind, detail)} · {humanSize(file.data.length)}
    </p>
  );
}

export function FileBody({
  file,
  imagePath,
  markdownPath,
  kind,
  line,
  onOpen,
}: {
  markdownPath?: string;
  imagePath?: string;
  file: { name: string; data: Uint8Array };
  kind: PreviewKind;
  line: number | null;
  onOpen(path: string): Promise<string | null>;
}) {
  const text = useMemo(
    () => (kind === "markdown" || kind === "table" || kind === "html" || kind === "diagram" || kind === "text" ? (decodeText(file.data) ?? "") : ""),
    [file, kind],
  );
  if (kind === "markdown") {
    if (markdownPath) return <MarkdownEditor path={markdownPath} fallback={text} />;
    return (
      <div className="file-doc">
        <FileLinks.Provider value={onOpen}>
          <Markdown text={text} />
        </FileLinks.Provider>
      </div>
    );
  }
  if (kind === "table") return <FileTable name={file.name} text={text} />;
  if (kind === "image") return <ImageGallery initial={linkedImage(imagePath ?? file.name)} pixels={file.data} />;
  if (kind === "html") return <FileHtml name={file.name} text={text} line={line} />;
  if (kind === "diagram") {
    return (
      <div className="file-doc file-diagram">
        <MermaidDiagram source={text} complete={true} />
      </div>
    );
  }
  if (kind === "text") return <FileText text={text} line={line} />;
  const big = file.data.length > PREVIEW_MAX_BYTES;
  return (
    <div className="file-empty">
      <strong>{big ? "Too large to preview" : "No preview for this file"}</strong>
      <p>{big ? `Previews stop at ${humanSize(PREVIEW_MAX_BYTES)}. Download it to open it on your computer.` : "Download it to open it on your computer."}</p>
    </div>
  );
}

const ZOOM_MIN = 50;
const ZOOM_MAX = 200;
const ZOOM_STEP = 25;

function FileHtml({ name, text, line }: { name: string; text: string; line: number | null }) {
  const [source, setSource] = useState(false);
  const [zoom, setZoom] = useState(100);
  const scale = zoom / 100;
  return (
    <>
      <div className="file-preview-bar">
        <button className="btn-text" type="button" aria-pressed={source} onClick={() => setSource(!source)}>
          {source ? "Show preview" : "Show source"}
        </button>
        {!source && (
          <div className="file-zoom" role="group" aria-label="Diagram zoom">
            <button
              className="btn-icon"
              type="button"
              aria-label="Zoom out"
              title="Zoom out"
              disabled={zoom <= ZOOM_MIN}
              onClick={() => setZoom(Math.max(ZOOM_MIN, zoom - ZOOM_STEP))}
            >
              −
            </button>
            <button className="btn-text file-zoom-reset" type="button" aria-label="Reset zoom" title="Reset zoom" onClick={() => setZoom(100)}>
              {zoom}%
            </button>
            <button
              className="btn-icon"
              type="button"
              aria-label="Zoom in"
              title="Zoom in"
              disabled={zoom >= ZOOM_MAX}
              onClick={() => setZoom(Math.min(ZOOM_MAX, zoom + ZOOM_STEP))}
            >
              +
            </button>
          </div>
        )}
      </div>
      {source ? (
        <FileText text={text} line={line} />
      ) : (
        <div className="file-html" role="region" aria-label={`${name} preview`}>
          <iframe
            title={`${name} preview`}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={frameDocument({ html: text, csp: null })}
            style={{ width: `${100 / scale}%`, height: `${100 / scale}%`, transform: `scale(${scale})` }}
          />
        </div>
      )}
    </>
  );
}

function FileTable({ name, text }: { name: string; text: string }) {
  const view = useMemo(() => tableView(parseDelimited(text, delimiterFor(name, text))), [name, text]);
  if (!view.columns) return <p className="file-empty-line muted">This file is empty.</p>;
  const cols = Array.from({ length: view.columns }, (_, k) => k);
  const cls = (k: number) => (view.numeric[k] ? "num" : undefined);
  return (
    <>
      <div className="file-table" role="region" aria-label={`${name} table`} tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th className="row-num" aria-label="Row" />
              {cols.map((k) => (
                <th key={k} className={cls(k)} title={view.header[k]}>
                  {view.header[k] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row, r) => (
              <tr key={r}>
                <td className="row-num">{r + 1}</td>
                {cols.map((k) => (
                  <td key={k} className={cls(k)} title={row[k] && row[k].length > 40 ? row[k] : undefined}>
                    {row[k] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.total > view.rows.length && (
        <p className="file-note">
          Showing the first {view.rows.length.toLocaleString("en-US")} of {view.total.toLocaleString("en-US")} rows. Download the file for the rest.
        </p>
      )}
    </>
  );
}

function FileText({ text, line }: { text: string; line: number | null }) {
  const lines = useMemo(() => {
    const all = text.split("\n");
    if (all.length > 1 && all[all.length - 1] === "") all.pop();
    return all;
  }, [text]);
  const shown = lines.slice(0, TEXT_LINE_LIMIT);
  const hit = useRef<HTMLSpanElement>(null);
  useEffect(() => hit.current?.scrollIntoView({ block: "center" }), [text, line]);
  return (
    <>
      <pre className="file-text">
        <code>
          {shown.map((content, i) => (
            <span key={i} ref={i + 1 === line ? hit : undefined} className={i + 1 === line ? "file-line file-line-hit" : "file-line"}>
              {content}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
      {lines.length > shown.length && (
        <p className="file-note">
          Showing the first {shown.length.toLocaleString("en-US")} of {lines.length.toLocaleString("en-US")} lines. Download the file for the rest.
        </p>
      )}
    </>
  );
}
