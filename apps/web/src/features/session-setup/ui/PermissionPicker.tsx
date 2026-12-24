import { useRef, useState } from "react";
import { PERMISSIONS } from "@/entities/engine";
import type { Engine, Permission } from "@/shared/api";
import { AnchoredPopover, CHECK, CHEVRON_DOWN, Icon } from "@/shared/ui";

export function PermissionPicker({ engine, value, onChange }: { engine: Engine; value: Permission; onChange(p: Permission): void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const current = PERMISSIONS.find((p) => p.id === value) ?? PERMISSIONS[0];
  return (
    <div className="picker">
      <button
        type="button"
        ref={anchor}
        className={`btn-quiet permission ${value === "full" ? "permission-full" : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        title={current[engine]}
        onClick={() => setOpen(!open)}
      >
        <span>{current.label}</span>
        <span className="muted">
          <Icon d={CHEVRON_DOWN} size={12} />
        </span>
      </button>
      {open && (
        <AnchoredPopover anchor={anchor} label="Permissions" onClose={() => setOpen(false)}>
          <div className="popover-heading">
            <strong>Permissions</strong>
          </div>
          <div className="permission-menu choice-menu" role="menu">
            {PERMISSIONS.map((p) => (
              <button
                type="button"
                key={p.id}
                role="menuitemradio"
                aria-checked={p.id === value}
                className={`picker-item permission-item ${p.id === value ? "active" : ""}`}
                onClick={() => {
                  onChange(p.id);
                  setOpen(false);
                }}
              >
                <span className="permission-label">{p.label}</span>
                <span className="muted small">{p[engine]}</span>
                {p.id === value && <Icon d={CHECK} size={13} />}
              </button>
            ))}
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}
