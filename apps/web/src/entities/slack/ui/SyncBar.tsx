export function SyncBar({ done, total }: { done: number; total: number }) {
  return (
    <span
      className={`slack-sync-bar ${total ? "" : "unknown"}`}
      role="progressbar"
      aria-label="Import progress"
      aria-valuemin={0}
      aria-valuemax={total || undefined}
      aria-valuenow={total ? done : undefined}
    >
      <span style={{ width: total ? `${Math.round((done / total) * 100)}%` : undefined }} />
    </span>
  );
}
