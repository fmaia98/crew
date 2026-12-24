import { type CSSProperties, useEffect, useState } from "react";
import { AttachmentPreview } from "@/entities/file";
import type { SlackFile } from "@/shared/api";
import { humanSize } from "@/shared/lib";
import { Icon } from "@/shared/ui";

const DOWNLOAD = "M12 4v11M7 10l5 5 5-5M5 20h14";
const PLAY = "M8 5v14l11-7Z";

export type FetchFile = (ts: string, id: string, thumb: boolean) => Promise<{ url?: string; mime?: string; error?: string }>;

const fileWhat = (f: SlackFile) =>
  f.kind?.startsWith("image/") ? "Image" : f.kind?.startsWith("video/") ? "Video" : f.kind?.startsWith("audio/") ? "Audio" : "File";

export function FileView({ f, fetch }: { f: SlackFile; fetch?: (thumb: boolean) => Promise<{ url?: string; mime?: string; error?: string }> }) {
  const what = fileWhat(f);
  const image = what === "Image";
  const [thumb, setThumb] = useState<string | null>(null);
  const [full, setFull] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!image || !fetch) return;
    let live = true;
    void fetch(!!f.thumb).then((r) => {
      if (!live) return;
      if (r.url && r.mime?.startsWith("image/")) setThumb(r.url);
      else setError(r.error ?? "Slack sent no picture.");
    });
    return () => {
      live = false;
    };
  }, [f.id, f.kind, f.thumb, !!fetch]);
  const whole = async (): Promise<{ url?: string; mime?: string }> => {
    if (!fetch) return {};
    setBusy(true);
    setError(null);
    const r = await fetch(false);
    setBusy(false);
    if (r.error || !r.url) setError(r.error ?? "Slack did not send the file.");
    return r;
  };
  const save = async () => {
    const r = await whole();
    if (!r.url) return;
    const a = document.createElement("a");
    a.href = r.url;
    a.download = f.name;
    document.body.append(a);
    a.click();
    a.remove();
  };
  const play = async () => {
    const r = await whole();
    if (r.url && (r.mime?.startsWith("video/") || r.mime?.startsWith("audio/") || r.mime?.startsWith("image/"))) setFull(r.url);
  };
  const size = f.size ? humanSize(f.size) : "";
  const inSlack = f.url && /^https:\/\//.test(f.url) ? f.url : null;
  const caption = (
    <span className="slack-file-caption small">
      <span className="slack-file-kind">{what}</span>
      {fetch && what === "File" ? (
        <button type="button" className="btn-text slack-file-name" aria-label={`Open ${f.name}`} onClick={() => setOpen(true)}>
          {f.name}
        </button>
      ) : (
        <span className="slack-file-name">{f.name}</span>
      )}
      {size && <span className="muted">{size}</span>}
      {fetch && (
        <button type="button" className="btn-icon" aria-label={`Save ${f.name}`} title="Save" disabled={busy} onClick={() => void save()}>
          <Icon d={DOWNLOAD} size={14} />
        </button>
      )}
      {inSlack && (
        <a className="muted" href={inSlack} target="_blank" rel="noopener noreferrer">
          Open in Slack
        </a>
      )}
    </span>
  );
  if (!fetch) return <span className="slack-file slack-file-plain">{caption}</span>;
  const ratio = f.w && f.h ? `${f.w} / ${f.h}` : undefined;
  return (
    <div className={`slack-file slack-file-${what.toLowerCase()}`}>
      {image && (
        <button
          type="button"
          className="slack-file-picture"
          aria-label={`Open ${f.name}`}
          style={ratio ? ({ aspectRatio: ratio } as CSSProperties) : undefined}
          disabled={!thumb}
          onClick={() => setOpen(true)}
        >
          {thumb ? <img src={thumb} alt={f.name} /> : <span className="muted small">{error ? "Not shown" : "Loading…"}</span>}
        </button>
      )}
      {(what === "Video" || what === "Audio") &&
        (full ? (
          what === "Video" ? (
            <video className="slack-file-video" src={full} controls autoPlay aria-label={f.name} />
          ) : (
            <audio src={full} controls autoPlay aria-label={f.name} />
          )
        ) : (
          <button type="button" className="slack-file-play" aria-label={`Play ${f.name}`} disabled={busy} onClick={() => void play()}>
            {busy ? <span className="send-wait" aria-label="Loading" /> : <Icon d={PLAY} size={18} />}
            <span>{busy ? "Loading…" : "Play"}</span>
          </button>
        ))}
      {caption}
      {error && (
        <p className="small automation-reason" role="alert">
          {error}
        </p>
      )}
      {open && (
        <AttachmentPreview
          name={f.name}
          load={async () => {
            const reply = await fetch(false);
            if (!reply.url) throw new Error(reply.error ?? "Slack did not send the file.");
            return reply.url;
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
