import { useRef, useState } from "react";
import { AnchoredPopover } from "./AnchoredPopover";
import { Icon } from "./Icon";

export function SelectPicker<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  className = "",
}: {
  label: string;
  disabled?: boolean;
  className?: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange(value: T): void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchable = options.length > 10;
  const filter = searchable ? query.trim().toLocaleLowerCase() : "";
  const matches = filter ? options.filter((item) => item.label.toLocaleLowerCase().includes(filter)) : options;
  const close = () => {
    setQuery("");
    setOpen(false);
  };
  const selected = options.find((option) => option.value === value);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`btn select-trigger ${className}`}
        disabled={disabled}
        aria-label={label}
        aria-description={selected?.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span>{selected?.label}</span>
        <Icon d="m6 9 6 6 6-6" size={12} />
      </button>
      {open && !disabled && (
        <AnchoredPopover anchor={anchor} label={label} variant="select-panel" onClose={close}>
          <div className="popover-heading">
            <strong>{label}</strong>
          </div>
          {searchable && (
            <input
              className="menu-search"
              aria-label={`Filter ${label}`}
              placeholder="Filter options"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && matches.length) {
                  event.preventDefault();
                  onChange(matches[0].value);
                  close();
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  list.current?.querySelector("button")?.focus();
                }
              }}
            />
          )}
          <div ref={list} className="choice-menu" role="menu" aria-label={label}>
            {matches.map((option) => (
              <button
                key={option.value}
                type="button"
                className="picker-item"
                role="menuitemradio"
                aria-checked={option.value === value}
                onClick={() => {
                  onChange(option.value);
                  close();
                }}
              >
                <span>{option.label}</span>
                {option.value === value && <Icon d="m5 12 5 5 9-11" size={13} />}
              </button>
            ))}
          </div>
          {!matches.length && (
            <div className="picker-empty" role="status">
              No matching options
            </div>
          )}
        </AnchoredPopover>
      )}
    </>
  );
}
