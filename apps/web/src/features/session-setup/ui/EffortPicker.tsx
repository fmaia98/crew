import { useRef, useState } from "react";
import type { Choice } from "@/entities/engine";
import type { Models } from "@/shared/api";
import { capitalize } from "@/shared/lib";
import { AnchoredPopover, CHECK, CHEVRON_DOWN, Icon } from "@/shared/ui";

const EFFORT_DESCRIPTIONS: Record<string, string> = {
  minimal: "Responds quickly with little planning",
  low: "Suited to small edits and quick questions",
  medium: "Balanced for everyday tasks",
  high: "Thinks longer about tricky changes",
  xhigh: "More reasoning for complex tasks",
  max: "Deep reasoning for the hardest work",
  ultra: "The most reasoning this model offers",
};

export function EffortPicker({ models, value, onChange }: { models: Models; value: Choice; onChange(effort: string): void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const efforts = models[value.engine]?.find((m) => m.id === value.model)?.efforts ?? [];
  if (efforts.length === 0) return null;
  return (
    <div className="picker">
      <button
        type="button"
        ref={anchor}
        className="btn-quiet"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Effort ${capitalize(value.effort)}`}
        onClick={() => setOpen(!open)}
      >
        <span>{capitalize(value.effort)}</span>
        <span className="muted">
          <Icon d={CHEVRON_DOWN} size={12} />
        </span>
      </button>
      {open && (
        <AnchoredPopover anchor={anchor} label="Effort" onClose={() => setOpen(false)}>
          <div className="popover-heading">
            <strong>Effort</strong>
          </div>
          <div className="effort-menu choice-menu" role="menu" aria-label="Effort">
            {efforts.map((e) => (
              <button
                type="button"
                key={e}
                role="menuitemradio"
                aria-checked={e === value.effort}
                className={`picker-item ${e === value.effort ? "active" : ""}`}
                onClick={() => {
                  onChange(e);
                  setOpen(false);
                }}
              >
                <span>{capitalize(e)}</span>
                {EFFORT_DESCRIPTIONS[e] && <small className="muted">{EFFORT_DESCRIPTIONS[e]}</small>}
                {e === value.effort && <Icon d={CHECK} size={13} />}
              </button>
            ))}
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}
