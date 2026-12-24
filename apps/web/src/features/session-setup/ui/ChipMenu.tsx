import { type ReactNode, useRef } from "react";
import { AnchoredPopover, CHEVRON_DOWN, Icon } from "@/shared/ui";

export function ChipMenu(props: {
  icon: ReactNode;
  label: ReactNode;
  menuLabel: string;
  title?: string;
  open: boolean;
  setOpen(open: boolean): void;
  wide?: boolean;
  children: ReactNode;
}) {
  const { open, setOpen } = props;
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <div className={`picker${props.wide ? " picker-wide" : ""}`}>
      <button type="button" ref={anchor} className="chip" aria-haspopup="dialog" aria-expanded={open} title={props.title} onClick={() => setOpen(!open)}>
        {props.icon}
        <span className="chip-label">{props.label}</span>
        <Icon d={CHEVRON_DOWN} size={12} />
      </button>
      {open && (
        <AnchoredPopover
          anchor={anchor}
          label={props.menuLabel}
          variant={`chip-popover${props.wide ? " chip-popover-wide" : ""}`}
          onClose={() => setOpen(false)}
        >
          <div className="chip-menu-content">{props.children}</div>
        </AnchoredPopover>
      )}
    </div>
  );
}
