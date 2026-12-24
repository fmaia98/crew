import type { ReactNode } from "react";
import { CHEVRON_RIGHT, Icon } from "@/shared/ui";

export function SectionToggle({ label, open, onToggle, children }: { label: string; open: boolean; onToggle(): void; children?: ReactNode }) {
  return (
    <button type="button" className="list-head list-toggle section-toggle" aria-expanded={open} aria-label={label} onClick={onToggle}>
      <span>{label}</span>
      <span className={`tool-chevron ${open ? "open" : ""}`}>
        <Icon d={CHEVRON_RIGHT} size={11} />
      </span>
      {children}
    </button>
  );
}
