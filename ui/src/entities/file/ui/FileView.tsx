import { useEffect, useState } from "react";
import type { Actions, FileRead } from "@/entities/yard/@x/file";
import { linkedLine, type PreviewKind, previewKind, relativeTo, saveFile, shortPath } from "@/shared/lib";
import { FILE, Icon, IMPORT, REFRESH } from "@/shared/ui";
import { FileBody, FileMeta } from "./FileBody";

export function FileView({
  sessionId,
  path,
  nonce,
  home,
  actions,
  onOpen,
}: {
  sessionId: string;
  path: string;
  nonce: number;
  home: string;
  actions: Actions;
  onOpen(path: string): Promise<string | null>;
}) {
  const [read, setRead] = useState<FileRead | null>(null);
  const [loading, setLoading] = useState(true);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    actions.readFile(sessionId, path).then((result) => {
      if (!live) return;
      setRead(result);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [sessionId, path, nonce, again]);
  useEffect(() => setRead(null), [sessionId, path]);

  const file = read && !("error" in read) ? read : null;
  const kind: PreviewKind = file ? previewKind(file.name, file.data) : "none";
  const name = file?.name ?? fileLabel(path);
  const reload = () => setAgain((n) => n + 1);

  return (
    <section className="pane-body file-view" aria-label={`File ${name}`} aria-busy={loading || undefined}>
      <header className="file-head">
        <span className="file-badge" aria-hidden="true">
          <Icon d={FILE} size={16} />
        </span>
        <h2 className="file-name" title={name}>
          {name}
        </h2>
        <button type="button" className="btn-icon file-reload" aria-label="Reload file" title="Reload file" disabled={loading} onClick={reload}>
          <Icon d={REFRESH} />
        </button>
        <button type="button" className="btn file-download" disabled={!file} onClick={() => file && saveFile(file.name, file.data)}>
          <Icon d={IMPORT} size={14} />
          Download
        </button>
        {file && <FileMeta file={file} kind={kind} />}
        {file && (
          <p className="file-path" title={file.path}>
            {shortPath(file.path, home)}
          </p>
        )}
      </header>
      {read && "error" in read ? (
        <div className="file-empty" role="alert">
          <strong>Couldn't open this file</strong>
          <p>{read.error}</p>
          <button type="button" className="btn" onClick={reload}>
            Try again
          </button>
        </div>
      ) : !file ? (
        <p className="file-loading muted shimmer">Opening {name}…</p>
      ) : (
        <FileBody
          key={file.path}
          file={file}
          imagePath={path}
          markdownPath={file.path}
          kind={kind}
          line={linkedLine(path)}
          onOpen={(link) => onOpen(relativeTo(file.path, link))}
        />
      )}
    </section>
  );
}

export function fileLabel(path: string): string {
  const last =
    path
      .replace(/^(?:file:\/\/(?:localhost)?|sandbox:)/i, "")
      .replace(/\/+$/, "")
      .split("/")
      .pop() ?? "";
  return last.replace(/#L\d.*$/, "").replace(/(?::\d+(?:-\d+)?){1,2}$/, "") || "File";
}
