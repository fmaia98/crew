import { useEffect, useState } from "react";

export function DeleteButton({ worktree, onConfirm }: { worktree: boolean; onConfirm(removeWorktree: boolean): void }) {
  const [armed, setArmed] = useState(false);
  const answer = (e: { detail: number }, removeWorktree?: boolean) => {
    if (e.detail >= 2) return;
    onConfirm(removeWorktree ?? false);
  };
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), worktree ? 5000 : 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  if (worktree && armed) {
    return (
      <>
        <button type="button" className="btn-text bar-choice bar-armed" onClick={(e) => answer(e, false)}>
          <span className="label-wide">Delete session</span>
          <span className="label-narrow">Delete</span>
        </button>
        <button type="button" className="btn-text bar-choice bar-armed" onClick={(e) => answer(e, true)}>
          <span className="label-wide">Delete and remove worktree</span>
          <span className="label-narrow">Delete + worktree</span>
        </button>
      </>
    );
  }
  return (
    <button type="button" className={armed ? "btn-text bar-choice bar-armed" : "btn-text bar-choice"} onClick={(e) => (armed ? answer(e) : setArmed(true))}>
      {armed ? "Delete session?" : "Delete"}
    </button>
  );
}
