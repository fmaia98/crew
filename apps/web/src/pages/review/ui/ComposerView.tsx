import type { replyTo } from "../lib/review";
import type { Composer, Sent } from "../model/types";

export function ComposerView({
  composer,
  onChange,
  onSubmit,
  onCancel,
}: {
  composer: Composer;
  onChange(text: string): void;
  onSubmit(how: "now" | "queue"): void;
  onCancel(): void;
}) {
  const ask = composer.kind === "ask";
  return (
    <div className="rv-composer">
      {composer.target.file && (
        <div className="rv-composer-at muted">
          {composer.target.file}
          {composer.target.line ? `:${composer.target.line}` : ""}
        </div>
      )}
      <textarea
        autoFocus
        rows={2}
        value={composer.text}
        placeholder={ask ? "Why this change?" : "Comment for the session"}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit("now");
          }
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="rv-composer-row">
        <button type="button" className="btn-text" onClick={onCancel}>
          Cancel
        </button>
        {!ask && (
          <button type="button" className="btn" disabled={!composer.text.trim()} onClick={() => onSubmit("queue")}>
            Queue
          </button>
        )}
        <button type="button" className="btn-primary" disabled={!ask && !composer.text.trim()} onClick={() => onSubmit("now")}>
          {ask ? "Ask" : "Send"}
        </button>
      </div>
    </div>
  );
}

export function SentThread({ sent, reply }: { sent: Sent; reply: ReturnType<typeof replyTo> }) {
  return (
    <div className="rv-thread">
      <p className="you">{sent.label}</p>
      {sent.quiet ? null : reply.state === "answered" ? (
        <p className="agent">{reply.text}</p>
      ) : (
        <p className="agent muted">{reply.state === "unsent" ? "Sending…" : "Working…"}</p>
      )}
    </div>
  );
}
