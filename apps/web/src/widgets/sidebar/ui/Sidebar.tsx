import { type DragEvent as ReactDragEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { conversationOf } from "@/entities/agent";
import { hiddenFromSidebar, runsAttention } from "@/entities/automation";
import { dragHasSession, SESSION_DRAG_TYPE, type sidebarLayout, type useSeen } from "@/entities/session";
import type { Actions, State } from "@/entities/yard";
import { approvalCount } from "@/features/approvals";
import type { Agent, SessionMeta } from "@/shared/api";
import { NARROW } from "@/shared/config";
import { useMedia } from "@/shared/lib";
import { APPROVE, ARROW_DOWN, ARROW_UP, CLOCK, GEAR, Icon, IMPORT, PLUG, SEARCH } from "@/shared/ui";
import { type DropTarget, dropUpdate } from "../lib/sidebarDrop";
import { SECTIONS_KEY, useCollapsedGroups } from "../model/collapsedGroups";
import { useOffscreenUnread } from "../model/offscreenUnread";
import type { RowDrag } from "../model/rowDrag";
import { useSidebarPlacement } from "../model/sidebarPlacement";
import { AgentRow } from "./AgentRow";
import { FoldedMark, GroupHead } from "./GroupHead";
import { RUNS_MARK } from "./marks";
import { NewSessionButton } from "./NewSessionButton";
import { SectionToggle } from "./SectionToggle";
import { SessionRow } from "./SessionRow";
import { SidebarPlacementMenu, type SidebarReadAction } from "./SidebarPlacementMenu";
import { sessionTrees } from "./sessionTrees";

const SPRING_OPEN_MS = 600;

export function Sidebar({
  state,
  seen,
  actions,
  sessions: all,
  layout,
  open,
  hidden,
  nativeMenu,
  dragRef,
  onImport,
  onNavigate,
  collapseControl,
}: {
  state: State;
  seen: ReturnType<typeof useSeen>;
  actions: Actions;
  sessions: SessionMeta[];
  layout: ReturnType<typeof sidebarLayout>;
  open: boolean;
  hidden: boolean;
  nativeMenu: boolean;
  dragRef: RefObject<string | null>;
  onImport(): void;
  onNavigate(): void;
  collapseControl: ReactNode;
}) {
  const { pinned, ungrouped: active, groups, archived } = layout;
  const { placements, place } = useSidebarPlacement();
  const agentKey = (a: Agent) => `agent:${a.id}`;
  const sidebarKeys = state.agents.map(agentKey);
  const extraGroups = new Map<string, string[]>();
  const extraPinned: string[] = [];
  for (const key of sidebarKeys) {
    const placement = placements[key];
    if (placement?.pinned) extraPinned.push(key);
    else if (placement?.group) {
      const members = extraGroups.get(placement.group) ?? [];
      members.push(key);
      extraGroups.set(placement.group, members);
    }
  }
  const groupsByName = new Map(groups.map((group) => [group.name, group.sessions]));
  const shownGroups = [...new Set([...groupsByName.keys(), ...extraGroups.keys()])].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }) || (a < b ? -1 : 1),
  );
  const groupNames = [
    ...new Set([
      ...all.flatMap((s) => (s.group && !s.archived ? [s.group] : [])),
      ...sidebarKeys.map((key) => placements[key]?.group).filter((group): group is string => !!group),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  const unplaced = (key: string) => !placements[key]?.pinned && !placements[key]?.group;
  const agents = state.agents.filter((a) => unplaced(agentKey(a)));
  const [collapsed, toggleGroup] = useCollapsedGroups();
  const [folded, toggleSection] = useCollapsedGroups(SECTIONS_KEY);
  const { route } = state;
  const sessionList = useRef<HTMLDivElement>(null);
  const { above: unreadAbove, below: unreadBelow, jump: jumpToUnread } = useOffscreenUnread(sessionList);
  const narrow = useMedia(NARROW);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const endDrag = () => {
    dragRef.current = null;
    setDragId(null);
    setOver(null);
  };
  const rowDrag = (id: string): RowDrag => ({
    dragging: dragId === id,
    start: (sid) => {
      dragRef.current = sid;
      setTimeout(() => dragRef.current === sid && setDragId(sid), 0);
    },
    end: endDrag,
  });
  const dropZone = (key: string, target: DropTarget) => ({
    className: `drop-zone ${over === key ? "drop-over" : ""}`,
    onDragOver: (e: ReactDragEvent<HTMLDivElement>) => {
      if (!dragHasSession(e.dataTransfer)) return;
      const s = dragRef.current ? state.sessions[dragRef.current] : undefined;
      if (!s || !dropUpdate(s, target)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (over !== key) setOver(key);
    },
    onDragLeave: (e: ReactDragEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? null : o));
    },
    onDrop: (e: ReactDragEvent<HTMLDivElement>) => {
      const id = e.dataTransfer.getData(SESSION_DRAG_TYPE);
      const s = state.sessions[id];
      const update = s && dropUpdate(s, target);
      endDrag();
      if (!update) return;
      e.preventDefault();
      actions.place(id, update);
    },
  });
  const overGroup = over?.startsWith("group:") ? over.slice(6) : null;
  useEffect(() => {
    if (overGroup === null || !collapsed.has(overGroup)) return;
    const t = setTimeout(() => toggleGroup(overGroup), SPRING_OPEN_MS);
    return () => clearTimeout(t);
  }, [overGroup, collapsed]);
  const dragged = dragId ? state.sessions[dragId] : undefined;
  const runs = Object.values(state.sessions).filter(hiddenFromSidebar);
  const runsMark = runsAttention(runs);
  const approvals = approvalCount(state.sessions, state.agents);
  const archivedMark = runsAttention(archived);
  const inRun = route.page === "session" && !!state.sessions[route.id]?.automation;
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) nav.current?.querySelector<HTMLElement>(".nav-row")?.focus();
  }, [open]);
  const row = (s: SessionMeta) => (
    <SessionRow
      key={s.id}
      state={state}
      actions={actions}
      session={s}
      groups={groupNames}
      active={(route.page === "session" || route.page === "review") && route.id === s.id}
      seenAt={seen.seenAt(s.id)}
      unread={seen.isUnread(s.id)}
      onUnread={() => seen.markUnread(s.id)}
      onRead={() => seen.markRead(s.id)}
      drag={narrow ? undefined : rowDrag(s.id)}
    />
  );
  const placementMenu = (key: string, name: string, read?: SidebarReadAction) => (
    <SidebarPlacementMenu name={name} placement={placements[key] ?? {}} groups={groupNames} read={read} onPlace={(update) => place([key], update)} />
  );
  const agentRow = (a: Agent) => (
    <AgentRow
      key={agentKey(a)}
      route={route}
      state={state}
      actions={actions}
      agent={a}
      active={(route.page === "agent" && route.id === a.id) || (route.page === "session" && (route.id === a.chat || !!a.previous?.includes(route.id)))}
      seen={seen}
      menu={(read) => placementMenu(agentKey(a), a.name, read)}
    />
  );
  const extraRows = new Map(state.agents.map((agent) => [agentKey(agent), agentRow(agent)]));
  const extraSessions = new Map(state.agents.map((agent) => [agentKey(agent), conversationOf(agent, state.sessions)]));
  const placedChats = (keys: string[]) =>
    keys.flatMap((key) => {
      const chat = extraSessions.get(key);
      return chat ? [chat] : [];
    });
  const { roots, tree, members } = sessionTrees([...pinned, ...active, ...groups.flatMap((group) => group.sessions)], row, state.sessions);
  const pinnedRoots = roots(pinned);
  const activeRoots = roots(active);
  const pinnedMembers = members(pinnedRoots);
  const ungroupSlot = activeRoots.length === 0 && !!dragged && !!dropUpdate(dragged, { kind: "ungrouped" });
  return (
    <nav ref={nav} id="sidebar" className="sidebar" aria-label="Sessions" hidden={hidden}>
      <div className="titlebar-drag" data-tauri-drag-region="" aria-hidden="true" />
      <div className="sidebar-heading">
        <span className="brand">Crew</span>
        <span className="spacer" />
        {collapseControl}
      </div>
      <div className="sidebar-top">
        <button
          type="button"
          className="command-button"
          onClick={onNavigate}
          aria-label="Go to session or page"
          aria-keyshortcuts={/Mac|iPhone|iPad/.test(navigator.platform) ? "Meta+K" : "Control+K"}
        >
          <Icon d={SEARCH} size={14} />
          <span className="command-text">Search or jump to</span>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>
        </button>
        <NewSessionButton state={state} actions={actions} mark={archivedMark} />
        {(approvals > 0 || route.page === "approvals") && (
          <button
            type="button"
            className={`nav-row nav-approvals ${route.page === "approvals" ? "active" : ""}`}
            aria-current={route.page === "approvals" ? "page" : undefined}
            onClick={() => actions.go({ page: "approvals" })}
          >
            <Icon d={APPROVE} />
            Approvals
            {approvals > 0 && (
              <span className="nav-count" aria-label={`${approvals} waiting for you`}>
                {approvals}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          className={`nav-row ${route.page === "automations" || route.page === "automation" || inRun ? "active" : ""}`}
          onClick={() => actions.go({ page: "automations" })}
        >
          <Icon d={CLOCK} />
          Automations
          {runsMark && (
            <span
              className={`dot ${runsMark === "approval" ? "dot-needs_approval" : "dot-running"}`}
              role="img"
              aria-label={RUNS_MARK[runsMark]}
              title={RUNS_MARK[runsMark]}
            />
          )}
        </button>
        <button type="button" className={`nav-row ${route.page === "connectors" ? "active" : ""}`} onClick={() => actions.go({ page: "connectors" })}>
          <Icon d={PLUG} />
          Connectors
          {Object.values(state.sessions).some((x) => x.needsConnector?.some((c) => !c.outcome)) && (
            <span className="dot dot-needs_approval" role="img" aria-label="A session asks for a connector" title="A session asks for a connector" />
          )}
        </button>
        {!nativeMenu && (
          <>
            <button type="button" className="nav-row" onClick={onImport}>
              <Icon d={IMPORT} />
              Import
            </button>
            <button type="button" className={`nav-row ${route.page === "settings" ? "active" : ""}`} onClick={() => actions.go({ page: "settings" })}>
              <Icon d={GEAR} />
              Settings
            </button>
          </>
        )}
      </div>
      <div className="session-list-frame">
        <div className="session-list" ref={sessionList}>
          {agents.length > 0 && (
            <div className="agent-dms" role="group" aria-label="Mates">
              <SectionToggle label="Mates" open={!folded.has("agents")} onToggle={() => toggleSection("agents")}>
                {folded.has("agents") && <span className="muted">{agents.length}</span>}
              </SectionToggle>
              {!folded.has("agents") && agents.map(agentRow)}
            </div>
          )}
          {(pinned.length > 0 || extraPinned.length > 0) && (
            <div {...dropZone("pinned", { kind: "pinned" })}>
              <SectionToggle label="Pinned" open={!folded.has("pinned")} onToggle={() => toggleSection("pinned")}>
                {folded.has("pinned") && (
                  <FoldedMark sessions={[...pinnedMembers, ...placedChats(extraPinned)]} count={pinnedMembers.length + extraPinned.length} />
                )}
              </SectionToggle>
              {!folded.has("pinned") && (
                <>
                  {pinnedRoots.map(tree)}
                  {extraPinned.map((key) => extraRows.get(key))}
                </>
              )}
            </div>
          )}
          {(activeRoots.length > 0 || ungroupSlot) && (
            <div {...dropZone("ungrouped", { kind: "ungrouped" })}>
              {activeRoots.length > 0 && (
                <SectionToggle label="Sessions" open={!folded.has("sessions")} onToggle={() => toggleSection("sessions")}>
                  {folded.has("sessions") && <FoldedMark sessions={members(activeRoots)} />}
                </SectionToggle>
              )}
              {!folded.has("sessions") && activeRoots.map(tree)}
              {ungroupSlot && <div className="drop-slot">{dragged?.group ? "Drop here to remove from group" : "Drop here to unpin"}</div>}
            </div>
          )}
          {all.length === 0 && <div className="empty">No sessions yet.</div>}
          {shownGroups.map((name) => {
            const sessions = groupsByName.get(name) ?? [];
            const keys = extraGroups.get(name) ?? [];
            const zone = dropZone(`group:${name}`, { kind: "group", name });
            return (
              <div key={name} {...zone} className={`${zone.className} group-zone`}>
                <GroupHead
                  name={name}
                  count={sessions.length + keys.length}
                  open={!collapsed.has(name)}
                  onToggle={() => toggleGroup(name)}
                  mark={runsAttention([...sessions, ...placedChats(keys)])}
                  onMove={(group) => {
                    for (const session of all) if (session.group === name) actions.setGroup(session.id, group);
                    place(
                      Object.keys(placements).filter((key) => placements[key].group === name),
                      { group },
                    );
                  }}
                />
                {!collapsed.has(name) && (
                  <>
                    {roots(sessions).map(tree)}
                    {keys.map((key) => extraRows.get(key))}
                  </>
                )}
              </div>
            );
          })}
        </div>
        {unreadAbove && (
          <button type="button" className="unread-pill unread-pill-top" onClick={() => jumpToUnread("above")}>
            <Icon d={ARROW_UP} size={12} />
            Unread
          </button>
        )}
        {unreadBelow && (
          <button type="button" className="unread-pill unread-pill-bottom" onClick={() => jumpToUnread("below")}>
            <Icon d={ARROW_DOWN} size={12} />
            Unread
          </button>
        )}
      </div>
    </nav>
  );
}
