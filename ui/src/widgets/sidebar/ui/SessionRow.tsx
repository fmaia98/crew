import { useRef, useState } from "react";
import { agentOf } from "@/entities/agent";
import { designProgress, pickedLabel } from "@/entities/design";
import { accountLabel, EngineIcon, modelName } from "@/entities/engine";
import { cleanGroupName, GROUP_NAME_MAX, ROW_LABEL, RowMark, rowState, SESSION_DRAG_TYPE } from "@/entities/session";
import { type Actions, accountsOn, hostName, hostOnline, modelsOn, type State } from "@/entities/yard";
import { SessionLinkMenu } from "@/features/session-links";
import { hostOf, type SessionMeta } from "@/shared/api";
import { AnchoredPopover, ARCHIVE, BRANCH, CHECK, CLOSE, FOLDER, FOLDER_PLUS, Icon, MORE, PENCIL, PIN, TRASH } from "@/shared/ui";
import type { RowDrag } from "../model/rowDrag";
import { SessionHandover } from "./SessionHandover";
import { SessionRename } from "./SessionRename";

export function SessionRow({
  state,
  actions,
  session: s,
  active,
  groups,
  seenAt,
  unread,
  onUnread,
  onRead,
  drag,
}: {
  state: State;
  actions: Actions;
  session: SessionMeta;
  active: boolean;
  groups: string[];
  seenAt: number;
  unread: boolean;
  onUnread(): void;
  onRead(): void;
  drag?: RowDrag;
}) {
  const host = hostOf(s);
  const online = host === "local" || hostOnline(state, host);
  const mark = rowState(s, seenAt, online, unread);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [groupPage, setGroupPage] = useState<"list" | "new" | "links" | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [handingOver, setHandingOver] = useState(false);
  const [newGroup, setNewGroup] = useState("");
  const more = useRef<HTMLButtonElement>(null);
  const close = () => {
    setMenu(false);
    setConfirm(false);
    setGroupPage(null);
    setNewGroup("");
  };
  const rowAccount = accountLabel(accountsOn(state, host), s);
  const rowFrames = s.kind === "design" && s.design ? designProgress(s.design, s.status === "running") : null;
  const rowLimited = s.kind === "design" && !!s.design?.limit && !s.design.continuedIn && s.status !== "running";
  const rowPicked = s.kind === "design" && s.design ? pickedLabel(s.design) : null;
  const rowAgent = agentOf(state.agents, s);
  const rowModel = modelName(modelsOn(state, host), s.engine, s.model);
  const handoffSource = s.handoffFrom && Object.values(state.sessions).find((candidate) => candidate.handoffKey === s.handoffFrom);
  const parentTitle = s.parent ? state.sessions[s.parent]?.title : handoffSource ? handoffSource.title : undefined;
  const isLinked = !!(s.parent || s.handoffFrom);
  const linkLabel = parentTitle ? `Linked to ${parentTitle}` : "Linked session";
  const rowDetail = [
    rowAgent ? rowAgent.name : rowModel,
    ROW_LABEL[mark],
    rowAccount,
    isLinked ? linkLabel : "",
    host !== "local" ? `Runs on ${hostName(state, host)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const worktree = !!(s.branch && s.repo);
  const remove = (removeWorktree: boolean) => {
    close();
    actions.remove(s.id, removeWorktree);
  };
  const moveTo = (group: string | null) => {
    close();
    actions.setGroup(s.id, group);
  };
  return (
    <div
      className={`session-item ${menu ? "menu-open" : ""} ${drag?.dragging ? "dragging" : ""}`}
      draggable={!!drag && online && !s.archived}
      onDragStart={(e) => {
        if (!drag) return;
        e.dataTransfer.setData(SESSION_DRAG_TYPE, s.id);
        e.dataTransfer.effectAllowed = "move";
        close();
        drag.start(s.id);
      }}
      onDragEnd={() => drag?.end()}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu(true);
      }}
    >
      <button
        type="button"
        className={`session-row ${active ? "active" : ""} ${online ? "" : "offline"} ${mark === "answered" || mark === "unread" ? "unread" : ""}`}
        title={rowDetail}
        onClick={() => {
          onRead();
          actions.go({ page: "session", id: s.id });
        }}
      >
        <span className="row-engine">
          <EngineIcon engine={s.engine} size={16} />
          <RowMark state={mark} />
        </span>
        <span className="session-text">
          <span className="session-title">{s.title}</span>
          <span className="sr-only">
            {" · "}
            {s.kind === "design" && "design · "}
            {rowAgent ? rowAgent.name : rowModel} · <span className={`row-status row-status-${mark}`}>{ROW_LABEL[mark]}</span>
            {rowAccount && <span className="row-account"> · {rowAccount}</span>}
            {rowFrames && rowFrames.total > 0 && ` · ${rowFrames.done} of ${rowFrames.total} frames`}
            {rowLimited && " · out of usage"}
            {rowPicked && ` · ${rowPicked}`}
          </span>
        </span>
        {isLinked && s.kind !== "design" && (
          <span className="row-link-mark" role="img" aria-label={linkLabel}>
            <Icon d={BRANCH} size={13} />
          </span>
        )}
        {rowLimited ? (
          <span className="row-frames warn" aria-hidden="true">
            Out of usage
          </span>
        ) : rowPicked ? (
          <span className={`row-frames ${s.design?.picked?.status === "done" ? "ok" : ""}`} aria-hidden="true">
            {rowPicked}
          </span>
        ) : (
          rowFrames &&
          rowFrames.total > 0 && (
            <span className="row-frames" aria-hidden="true">
              {rowFrames.done}/{rowFrames.total}
            </span>
          )
        )}
      </button>
      <button
        type="button"
        className="btn-icon row-archive"
        aria-label={`${s.archived ? "Restore" : "Archive"} ${s.title}`}
        title={s.archived ? "Restore" : "Archive"}
        disabled={!online}
        onClick={() => actions.setArchived(s.id, !s.archived)}
      >
        <Icon d={ARCHIVE} size={15} />
      </button>
      <button
        type="button"
        ref={more}
        className="btn-icon row-more"
        aria-label={`Actions for ${s.title}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => (menu ? close() : setMenu(true))}
      >
        <Icon d={MORE} size={16} />
      </button>
      {renaming && <SessionRename anchor={more} title={s.title} onSave={(title) => actions.rename(s.id, title)} onClose={() => setRenaming(false)} />}
      {handingOver && <SessionHandover anchor={more} session={s} state={state} actions={actions} onClose={() => setHandingOver(false)} />}
      {menu && (
        <AnchoredPopover anchor={more} label={`Actions for ${s.title}`} variant="row-menu" onClose={close}>
          {groupPage === "links" ? (
            <SessionLinkMenu
              session={s}
              sessions={state.sessions}
              actions={actions}
              online={online}
              close={close}
              back={() => setGroupPage(null)}
              hostName={(id) => hostName(state, id)}
            />
          ) : groupPage === "list" ? (
            <>
              <div className="row-menu-note">Move to group</div>
              {groups
                .filter((g) => g !== s.group)
                .map((g) => (
                  <button type="button" key={g} className="picker-item menu-item" role="menuitem" onClick={() => moveTo(g)}>
                    <Icon d={FOLDER} size={14} />
                    <span className="menu-label">{g}</span>
                  </button>
                ))}
              <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => setGroupPage("new")}>
                <Icon d={FOLDER_PLUS} size={14} />
                New group…
              </button>
            </>
          ) : groupPage === "new" ? (
            <form
              className="row-menu-form"
              onSubmit={(e) => {
                e.preventDefault();
                const name = cleanGroupName(newGroup);
                if (name) moveTo(name);
              }}
            >
              <input
                className="field"
                autoFocus
                aria-label="Group name"
                placeholder="Group name"
                maxLength={GROUP_NAME_MAX}
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
              />
            </form>
          ) : !confirm ? (
            <>
              <button
                type="button"
                className="picker-item menu-item"
                role="menuitem"
                disabled={!online}
                onClick={() => {
                  close();
                  setRenaming(true);
                }}
              >
                <Icon d={PENCIL} size={14} />
                Rename…
              </button>
              <button
                type="button"
                className="picker-item menu-item"
                role="menuitem"
                disabled={!online}
                onClick={() => {
                  close();
                  setHandingOver(true);
                }}
              >
                <Icon d="M5 5v8a3 3 0 0 0 3 3h11m-5-5 5 5-5 5" />
                Handover…
              </button>
              <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => setGroupPage("links")}>
                <Icon d={BRANCH} size={14} />
                <span className="menu-label">Linked sessions…</span>
              </button>
              <button
                type="button"
                className="picker-item menu-item"
                role="menuitem"
                onClick={() => {
                  unread || mark === "answered" ? onRead() : onUnread();
                  close();
                }}
              >
                <Icon d={unread || mark === "answered" ? CHECK : "M4 6h16v12H4ZM4 6l8 6 8-6"} size={14} />
                {unread || mark === "answered" ? "Mark as read" : "Mark as unread"}
              </button>
              {!s.archived && (
                <button
                  type="button"
                  className="picker-item menu-item"
                  role="menuitem"
                  disabled={!online}
                  onClick={() => {
                    actions.setPinned(s.id, !s.pinned);
                    close();
                  }}
                >
                  <Icon d={PIN} size={14} />
                  {s.pinned ? "Unpin" : "Pin"}
                </button>
              )}
              {!s.archived && (
                <button type="button" className="picker-item menu-item" role="menuitem" disabled={!online} onClick={() => setGroupPage("list")}>
                  <Icon d={FOLDER} size={14} />
                  Move to group…
                </button>
              )}
              {!s.archived && s.group && (
                <button type="button" className="picker-item menu-item" role="menuitem" disabled={!online} onClick={() => moveTo(null)}>
                  <Icon d={CLOSE} size={14} />
                  Remove from group
                </button>
              )}
              <button
                type="button"
                className="picker-item menu-item"
                role="menuitem"
                disabled={!online}
                onClick={() => {
                  actions.setArchived(s.id, !s.archived);
                  close();
                }}
              >
                <Icon d={ARCHIVE} size={14} />
                {s.archived ? "Restore" : "Archive"}
              </button>
              <div className="menu-divider" />
              <button type="button" className="picker-item menu-item danger" role="menuitem" disabled={!online} onClick={() => setConfirm(true)}>
                <Icon d={TRASH} size={14} />
                Delete…
              </button>
            </>
          ) : (
            <>
              <div className="row-menu-note">
                {s.status === "running" || s.status === "needs_approval" ? "It is still working; deleting stops it. " : ""}
                This can't be undone.
              </div>
              <button type="button" className="picker-item menu-item danger" role="menuitem" onClick={() => remove(false)}>
                {worktree ? "Delete, keep the worktree" : "Delete session"}
              </button>
              {worktree && (
                <button type="button" className="picker-item menu-item danger" role="menuitem" onClick={() => remove(true)}>
                  Delete and remove the worktree
                </button>
              )}
              <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </>
          )}
        </AnchoredPopover>
      )}
    </div>
  );
}
