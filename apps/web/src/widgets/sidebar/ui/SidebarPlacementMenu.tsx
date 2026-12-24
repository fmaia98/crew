import { useRef, useState } from "react";
import { cleanGroupName, GROUP_NAME_MAX } from "@/entities/session";
import { AnchoredPopover, CHECK, CLOSE, FOLDER, FOLDER_PLUS, Icon, MORE, PIN } from "@/shared/ui";
import type { Placement } from "../model/sidebarPlacement";

export interface SidebarReadAction {
  marked: boolean;
  toggle(): void;
}

export function SidebarPlacementMenu({
  name,
  placement,
  groups,
  read,
  onPlace,
}: {
  name: string;
  placement: Placement;
  groups: string[];
  read?: SidebarReadAction;
  onPlace(update: Placement): void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<"actions" | "groups" | "new" | null>(null);
  const [draft, setDraft] = useState("");
  const apply = (update: Placement) => {
    setMenu(null);
    onPlace(update);
  };
  const label = `Actions for ${name}`;
  return (
    <>
      <button
        type="button"
        ref={anchor}
        className="btn-icon row-more"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!menu}
        onClick={() => setMenu(menu ? null : "actions")}
      >
        <Icon d={MORE} size={16} />
      </button>
      {menu && (
        <AnchoredPopover key={menu} anchor={anchor} label={label} variant="sidebar-placement-menu" onClose={() => setMenu(null)}>
          {menu === "actions" ? (
            <div className="choice-menu" role="menu" aria-label={label}>
              {read && (
                <button
                  type="button"
                  className="picker-item menu-item"
                  role="menuitem"
                  onClick={() => {
                    read.toggle();
                    setMenu(null);
                  }}
                >
                  <Icon d={read.marked ? CHECK : "M4 6h16v12H4ZM4 6l8 6 8-6"} size={14} />
                  {read.marked ? "Mark as read" : "Mark as unread"}
                </button>
              )}
              <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => apply({ pinned: !placement.pinned })}>
                <Icon d={PIN} size={14} />
                {placement.pinned ? "Unpin" : "Pin"}
              </button>
              <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => setMenu("groups")}>
                <Icon d={FOLDER} size={14} />
                Move to group…
              </button>
              {placement.group && (
                <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => apply({ group: null })}>
                  <Icon d={CLOSE} size={14} />
                  Remove from group
                </button>
              )}
            </div>
          ) : menu === "groups" ? (
            <div className="choice-menu" role="menu" aria-label="Move to group">
              {groups
                .filter((group) => group !== placement.group)
                .map((group) => (
                  <button type="button" key={group} className="picker-item menu-item" role="menuitem" onClick={() => apply({ group })}>
                    <Icon d={FOLDER} size={14} />
                    <span className="menu-label">{group}</span>
                  </button>
                ))}
              <button
                type="button"
                className="picker-item menu-item"
                role="menuitem"
                onClick={() => {
                  setDraft("");
                  setMenu("new");
                }}
              >
                <Icon d={FOLDER_PLUS} size={14} />
                New group…
              </button>
            </div>
          ) : (
            <form
              className="row-menu-form"
              onSubmit={(e) => {
                e.preventDefault();
                const group = cleanGroupName(draft);
                if (group) apply({ group });
              }}
            >
              <input
                className="field"
                autoFocus
                aria-label="Group name"
                placeholder="Group name"
                maxLength={GROUP_NAME_MAX}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </form>
          )}
        </AnchoredPopover>
      )}
    </>
  );
}
