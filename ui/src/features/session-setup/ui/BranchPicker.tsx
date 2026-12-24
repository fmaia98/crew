import { useEffect, useMemo, useState } from "react";
import { BRANCH, Icon } from "@/shared/ui";
import { ChipMenu } from "./ChipMenu";

export function BranchPicker(props: { current: string; branches: string[]; value: string; onChange(base: string): void }) {
  const { current, value } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);
  const options = useMemo(() => {
    const all = [current, ...props.branches.filter((b) => b !== current)];
    const lower = query.toLowerCase();
    return all.filter((b) => b.toLowerCase().includes(lower)).slice(0, 200);
  }, [current, props.branches, query]);
  const pick = (b: string) => {
    props.onChange(b === current ? "" : b);
    setOpen(false);
  };
  const shown = value || current;
  return (
    <ChipMenu icon={<Icon d={BRANCH} />} label={shown} menuLabel="Branches" title="Branch the worktree starts from" open={open} setOpen={setOpen}>
      <input
        className="menu-search"
        autoFocus
        placeholder="Search branches"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && options[0] && pick(options[0])}
        spellCheck={false}
        aria-label="Base branch"
      />
      <div className="menu-list">
        {options.map((b) => (
          <button type="button" key={b} className={`picker-item menu-item ${b === shown ? "active" : ""}`} onClick={() => pick(b)}>
            <span className="folder-name">{b}</span>
            {b === current && <span className="muted small menu-aside">current</span>}
          </button>
        ))}
        {options.length === 0 && <div className="picker-empty">No branch matches.</div>}
      </div>
    </ChipMenu>
  );
}
