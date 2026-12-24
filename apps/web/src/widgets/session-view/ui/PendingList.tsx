import { splitQuotes } from "@/entities/draft";
import type { PendingMessage } from "@/shared/api";
import { CLOSE, Icon } from "@/shared/ui";

export function PendingList({
  pending,
  busy,
  hint,
  onSteer,
  onEdit,
  onRemove,
}: {
  pending: PendingMessage[];
  busy: boolean;
  hint: string;
  onSteer?(id: string): void;
  onEdit(id: string): void;
  onRemove(id: string): void;
}) {
  if (pending.length === 0) return null;
  return (
    <section className="pending" aria-label="Waiting to send">
      <div className="muted small">{busy ? `Queued: ${hint}` : "Not sent: the last turn did not finish. It goes with your next message."}</div>
      {pending.map((p) => {
        const { quotes, text } = splitQuotes(p.text);
        return (
          <div className="pending-row" key={p.id}>
            <span className="pending-text">{text || quotes.map((q) => q.note || q.text).join(" ") || p.attachments?.map((a) => a.name).join(", ")}</span>
            {quotes.length > 0 && (
              <span className="muted small">
                {quotes.some((q) => q.note)
                  ? quotes.length === 1
                    ? "1 comment"
                    : `${quotes.length} comments`
                  : quotes.length === 1
                    ? "1 quote"
                    : `${quotes.length} quotes`}
              </span>
            )}
            {!!p.attachments?.length && <span className="muted small">{p.attachments.length === 1 ? "1 file" : `${p.attachments.length} files`}</span>}
            {onSteer && !(p.origin?.kind === "slack" && p.origin.fromCrew === true) && (
              <button type="button" className="btn-text pending-action pending-steer" title="Send to the current turn" onClick={() => onSteer(p.id)}>
                Steer
              </button>
            )}
            <button type="button" className="btn-text pending-action" aria-label="Edit" title="Back to the reply box (↑)" onClick={() => onEdit(p.id)}>
              Edit
            </button>
            <button type="button" className="btn-icon" aria-label="Remove from queue" title="Remove" onClick={() => onRemove(p.id)}>
              <Icon d={CLOSE} size={12} />
            </button>
          </div>
        );
      })}
    </section>
  );
}
