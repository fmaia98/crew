export function QueueNotice({ reason, starting, onStart }: { reason: string; starting: boolean; onStart(): void }) {
  return (
    <div className="queued-line">
      <span>Queued: {reason}.</span>
      <button type="button" className="btn" disabled={starting} onClick={onStart}>
        Start anyway
      </button>
    </div>
  );
}
