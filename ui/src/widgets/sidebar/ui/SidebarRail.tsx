import type { ReactNode } from "react";
import { AgentAvatar } from "@/entities/agent";
import { hiddenFromSidebar, runsAttention } from "@/entities/automation";
import { EngineIcon } from "@/entities/engine";
import { ROW_LABEL, RowMark, rowState, type sidebarLayout, type useSeen } from "@/entities/session";
import { type Actions, hostOnline, type State } from "@/entities/yard";
import { approvalCount } from "@/features/approvals";
import { hostOf } from "@/shared/api";
import type { Route } from "@/shared/config";
import { APPROVE, CLOCK, GEAR, Icon, IMPORT, PLUG, PLUS } from "@/shared/ui";
import { agentRowInfo } from "./AgentRow";
import { RUNS_MARK } from "./marks";

export function SidebarRail({
  state,
  actions,
  seen,
  layout,
  nativeMenu,
  onImport,
  expand,
}: {
  state: State;
  actions: Actions;
  seen: ReturnType<typeof useSeen>;
  layout: ReturnType<typeof sidebarLayout>;
  nativeMenu: boolean;
  onImport(): void;
  expand: ReactNode;
}) {
  const { route } = state;
  const approvals = approvalCount(state.sessions, state.agents);
  const runsMark = runsAttention(Object.values(state.sessions).filter(hiddenFromSidebar));
  const inRun = route.page === "session" && !!state.sessions[route.id]?.automation;
  const asksConnector = Object.values(state.sessions).some((x) => x.needsConnector?.some((c) => !c.outcome));
  const listed = [...layout.pinned, ...layout.ungrouped, ...layout.groups.flatMap((g) => g.sessions)];
  const ids = new Set(listed.map((s) => s.id));
  const sessions = listed.filter((s) => !s.parent || !ids.has(s.parent));
  const place = (label: string, icon: string, page: Route, active: boolean, mark?: ReactNode) => (
    <button
      type="button"
      className={`rail-item ${active ? "active" : ""}`}
      aria-label={label}
      title={label}
      aria-current={active ? "page" : undefined}
      onClick={() => actions.go(page)}
    >
      <Icon d={icon} size={17} />
      {mark}
    </button>
  );
  const dot = (kind: "approval" | "working") => (
    <span className={`dot rail-dot ${kind === "approval" ? "dot-needs_approval" : "dot-running"}`} aria-hidden="true" />
  );
  return (
    <nav className="sidebar-rail" aria-label="Sessions, folded">
      <div className="titlebar-drag" data-tauri-drag-region="" aria-hidden="true" />
      {expand}
      <div className="rail-places">
        {place("New session", PLUS, { page: "new" }, route.page === "new")}
        {(approvals > 0 || route.page === "approvals") &&
          place(
            approvals > 0 ? `Approvals · ${approvals} waiting for you` : "Approvals",
            APPROVE,
            { page: "approvals" },
            route.page === "approvals",
            approvals > 0 ? (
              <span className="rail-count" aria-hidden="true">
                {approvals}
              </span>
            ) : undefined,
          )}
        {place(
          runsMark ? `Automations · ${RUNS_MARK[runsMark]}` : "Automations",
          CLOCK,
          { page: "automations" },
          route.page === "automations" || route.page === "automation" || inRun,
          runsMark ? dot(runsMark) : undefined,
        )}
        {place(
          asksConnector ? "Connectors · A session asks for a connector" : "Connectors",
          PLUG,
          { page: "connectors" },
          route.page === "connectors",
          asksConnector ? dot("approval") : undefined,
        )}
        {!nativeMenu && (
          <>
            <button type="button" className="rail-item" aria-label="Import" title="Import" onClick={onImport}>
              <Icon d={IMPORT} size={17} />
            </button>
            {place("Settings", GEAR, { page: "settings" }, route.page === "settings")}
          </>
        )}
      </div>
      <div className="rail-list">
        {state.agents.length > 0 && (
          <div className="rail-group" role="group" aria-label="Mates">
            {state.agents.map((agent) => {
              const { chat, asks, mark, detail } = agentRowInfo(state, agent, seen);
              const active =
                (route.page === "agent" && route.id === agent.id) ||
                (route.page === "session" && (route.id === agent.chat || !!agent.previous?.includes(route.id)));
              return (
                <button
                  type="button"
                  key={agent.id}
                  className={`rail-item rail-face ${active ? "active" : ""} ${mark === "offline" ? "offline" : ""}`}
                  aria-label={`${agent.name} · ${asks ? "Asks you for something" : ROW_LABEL[mark]}`}
                  title={[agent.name, detail].filter(Boolean).join(" · ")}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    if (chat) seen.markRead(chat.id);
                    actions.go({ page: "agent", id: agent.id });
                  }}
                >
                  <span className="row-engine row-agent-face">
                    <AgentAvatar agent={agent} size="sm" busy={mark === "working"} />
                    <RowMark state={mark} />
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {sessions.length > 0 && (
          <div className="rail-group" role="group" aria-label="Sessions">
            {sessions.map((s) => {
              const host = hostOf(s);
              const mark = rowState(s, seen.seenAt(s.id), host === "local" || hostOnline(state, host), seen.isUnread(s.id));
              const active = (route.page === "session" || route.page === "review") && route.id === s.id;
              const label = `${s.title} · ${ROW_LABEL[mark]}`;
              return (
                <button
                  type="button"
                  key={s.id}
                  className={`rail-item ${active ? "active" : ""} ${mark === "offline" ? "offline" : ""}`}
                  aria-label={label}
                  title={label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    seen.markRead(s.id);
                    actions.go({ page: "session", id: s.id });
                  }}
                >
                  <span className="row-engine">
                    <EngineIcon engine={s.engine} size={16} />
                    <RowMark state={mark} />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </nav>
  );
}
