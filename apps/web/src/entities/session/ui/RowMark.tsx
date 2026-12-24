import type { RowState } from "../model/rowState";

export function RowMark({ state }: { state: RowState }) {
  return (
    <span className={`mark mark-${state}`} aria-hidden="true">
      {state === "approval" && <span className="mark-bang">!</span>}
    </span>
  );
}
