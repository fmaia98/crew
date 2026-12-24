import { useEffect, useState } from "react";

export function RemoveHost({ onConfirm, onUpdate }: { onConfirm(): void; onUpdate?(): void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <div className="host-foot">
      <button type="button" className="btn-text" onClick={(e) => (!armed ? setArmed(true) : e.detail < 2 && onConfirm())}>
        {armed ? "Click again to remove" : "Remove host"}
      </button>
      {armed && <span className="muted small">Its sessions keep running there.</span>}
      {onUpdate && !armed && (
        <button type="button" className="btn-text" onClick={onUpdate} title="Install the latest Crew there and restart it">
          Update Crew
        </button>
      )}
    </div>
  );
}
