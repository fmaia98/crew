import { useEffect, useRef, useState } from "react";
import type { Actions, State } from "@/entities/yard";
import { AnchoredPopover, ARCHIVE, AT, CHEVRON_DOWN, Icon, PLUS } from "@/shared/ui";
import { GROUP_MARK } from "./marks";

export function NewSessionButton({ state, actions, mark }: { state: State; actions: Actions; mark?: "approval" | "working" | null }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const close = () => setMenu(false);
  const active = state.route.page === "new";
  useEffect(() => setMenu(false), [state.route]);
  return (
    <div className={`sidebar-create ${active ? "active" : ""}`}>
      <button type="button" className={`nav-row ${active ? "active" : ""}`} onClick={() => actions.go({ page: "new" })}>
        <Icon d={PLUS} />
        New session
      </button>
      <button
        type="button"
        ref={anchor}
        className="btn-icon"
        aria-label="New conversation options"
        title="New conversation options"
        aria-haspopup="dialog"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      >
        <Icon d={CHEVRON_DOWN} size={14} />
        {!menu && state.route.page !== "archivedSessions" && mark && (
          <span className={`dot ${mark === "approval" ? "dot-needs_approval" : "dot-running"}`} role="img" aria-label={GROUP_MARK[mark]} />
        )}
      </button>
      {menu && (
        <AnchoredPopover anchor={anchor} label="New conversation options" variant="conversation-options" onClose={close}>
          <div className="choice-menu" role="menu" aria-label="New conversation">
            <button
              type="button"
              className="picker-item menu-item"
              role="menuitem"
              onClick={() => {
                close();
                actions.go({ page: "agentEdit", id: "new" });
              }}
            >
              <Icon d={PLUS} size={14} />
              New mate
            </button>
            <button
              type="button"
              className="picker-item menu-item"
              role="menuitem"
              onClick={() => {
                close();
                actions.go({ page: "agents" });
              }}
            >
              <Icon d={AT} size={14} />
              Manage mates
            </button>
            <button
              type="button"
              className="picker-item menu-item"
              role="menuitem"
              onClick={() => {
                close();
                actions.go({ page: "archivedSessions" });
              }}
            >
              <Icon d={ARCHIVE} size={14} />
              Archived sessions
            </button>
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}
