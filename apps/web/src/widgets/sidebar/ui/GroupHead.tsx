import { useRef, useState } from "react";
import { runsAttention } from "@/entities/automation";
import { cleanGroupName, GROUP_NAME_MAX } from "@/entities/session";
import type { SessionMeta } from "@/shared/api";
import { AnchoredPopover, CHEVRON_RIGHT, CLOSE, Icon, MORE, PENCIL } from "@/shared/ui";
import { GROUP_MARK } from "./marks";

export function GroupHead({
  name,
  count,
  open,
  onToggle,
  onMove,
  mark,
}: {
  name: string;
  count: number;
  open: boolean;
  onToggle(): void;
  onMove(group: string | null): void;
  mark: "approval" | "working" | null;
}) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const more = useRef<HTMLButtonElement>(null);
  const close = () => {
    setMenu(false);
  };
  const done = useRef(false);
  const rename = () => {
    if (done.current) return;
    done.current = true;
    const next = cleanGroupName(draft);
    setRenaming(false);
    if (!next || next === name) return;
    onMove(next);
  };
  return (
    <div className={`group-head session-item ${menu ? "menu-open" : ""}`}>
      {renaming ? (
        <input
          className="field group-rename"
          autoFocus
          aria-label="Group name"
          maxLength={GROUP_NAME_MAX}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              rename();
            } else if (e.key === "Escape") {
              done.current = true;
              setRenaming(false);
            }
          }}
        />
      ) : (
        <button type="button" className="list-head list-toggle group-toggle" aria-expanded={open} onClick={onToggle}>
          <span className={`tool-chevron ${open ? "open" : ""}`}>
            <Icon d={CHEVRON_RIGHT} size={11} />
          </span>
          <span className="group-name">{name}</span>
          <span className="muted">{count}</span>
          {!open && mark && (
            <span
              className={`dot ${mark === "approval" ? "dot-needs_approval" : "dot-running"}`}
              role="img"
              aria-label={GROUP_MARK[mark]}
              title={GROUP_MARK[mark]}
            />
          )}
        </button>
      )}
      {!renaming && (
        <button
          type="button"
          ref={more}
          className="btn-icon row-more"
          aria-label={`Actions for group ${name}`}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => (menu ? close() : setMenu(true))}
        >
          <Icon d={MORE} size={16} />
        </button>
      )}
      {menu && (
        <AnchoredPopover anchor={more} label={`Actions for group ${name}`} variant="row-menu" onClose={close}>
          <button
            type="button"
            className="picker-item menu-item"
            role="menuitem"
            onClick={() => {
              close();
              setDraft(name);
              done.current = false;
              setRenaming(true);
            }}
          >
            <Icon d={PENCIL} size={14} />
            Rename
          </button>
          <button
            type="button"
            className="picker-item menu-item"
            role="menuitem"
            onClick={() => {
              close();
              onMove(null);
            }}
          >
            <Icon d={CLOSE} size={14} />
            Ungroup
          </button>
        </AnchoredPopover>
      )}
    </div>
  );
}

export function FoldedMark({ sessions, count = sessions.length }: { sessions: SessionMeta[]; count?: number }) {
  const mark = runsAttention(sessions);
  return (
    <>
      <span className="muted">{count}</span>
      {mark && (
        <span
          className={`dot ${mark === "approval" ? "dot-needs_approval" : "dot-running"}`}
          role="img"
          aria-label={GROUP_MARK[mark]}
          title={GROUP_MARK[mark]}
        />
      )}
    </>
  );
}
