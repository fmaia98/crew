import { type CSSProperties, useMemo, useRef, useState } from "react";
import { isAgentConversation } from "@/entities/agent";
import { hiddenFromSidebar } from "@/entities/automation";
import { accountOf } from "@/entities/engine";
import { shownHosts, useHiddenHosts } from "@/entities/host";
import { rowState, sidebarLayout, useSeen } from "@/entities/session";
import { type Actions, accountsOn, hostName, hostOnline, usageOn } from "@/entities/yard";
import { HostStatusChip } from "@/features/host-status";
import { SlackIcons } from "@/features/slack-icons";
import { type UsageAccount, UsageBar } from "@/features/usage-meters";
import { hostOf, type SessionMeta } from "@/shared/api";
import { type Route, routeHash } from "@/shared/config";
import { CLOSE, DrawerContext, HistoryContext, Icon, LEFT_PANEL, Resizer } from "@/shared/ui";
import { ImportDialog } from "@/widgets/import-dialog";
import { type Attention, NavigationPalette } from "@/widgets/navigation-palette";
import { Sidebar, SidebarRail } from "@/widgets/sidebar";
import { useFileDropGuard } from "../model/useFileDropGuard";
import { useHistoryKeys } from "../model/useHistoryKeys";
import { useOverlays } from "../model/useOverlays";
import { SIDEBAR_W, useSidebarPanel } from "../model/useSidebarPanel";
import { useSlackInbox } from "../model/useSlackInbox";
import { useYard } from "../model/useYard";
import { Banners } from "./Banners";
import { RoutePage } from "./RoutePage";

export function App() {
  const { state: yardState, actions, navigation } = useYard();
  const { state, personal } = useSlackInbox(yardState, actions);
  const { route } = state;
  const slackSessions = new Set(state.slack?.places?.map((p) => p.sessionId));
  const sidebarSessions = Object.values(state.sessions).filter((s) => {
    if (hiddenFromSidebar(s)) return false;
    if (s.slackPlace || slackSessions.has(s.id)) return !!s.pinned;
    return !isAgentConversation(s, state.agents);
  });
  const sessionLayout = sidebarLayout(sidebarSessions);
  const [draftUsageAccount, setDraftUsageAccount] = useState<UsageAccount>();
  const visibleHosts = shownHosts(["local", ...state.hosts.map((host) => host.id)], useHiddenHosts());
  const agentChat = route.page === "agent" ? state.agents.find((a) => a.id === route.id)?.chat : undefined;
  const seen = useSeen(
    state.sessions,
    route.page === "session" ? route.id : route.page === "slack" ? (route.work ?? null) : (agentChat ?? null),
    state.restore,
  );
  const markFor = (session: SessionMeta) => rowState(session, seen.seenAt(session.id), hostOnline(state, hostOf(session)), seen.isUnread(session.id));
  const attentionFor = (session: SessionMeta): Attention | undefined => {
    const mark = markFor(session);
    const online = mark !== "offline";
    if (online && (session.needsYou || mark === "approval" || mark === "connector")) return "Needs attention";
    if (mark === "answered") return "Answered";
    if (mark === "unread") return "Unread";
  };
  const selectedSession = route.page === "session" ? state.sessions[route.id] : agentChat ? state.sessions[agentChat] : undefined;
  const selectedUsageAccount = selectedSession
    ? { host: hostOf(selectedSession), engine: selectedSession.engine, account: accountOf(selectedSession) }
    : route.page === "new"
      ? draftUsageAccount
      : undefined;
  const usage = {
    sources: visibleHosts.map((host) => ({
      host,
      name: hostName(state, host),
      usage: usageOn(state, host),
      accounts: accountsOn(state, host),
      engines: state.engines[host],
      online: hostOnline(state, host),
    })),
    selected: selectedUsageAccount,
    onManageAccounts: () => actions.go({ page: "connectors" }),
    onManage: (host: string) => actions.go({ page: "hosts", host, tab: "engines" }),
    onRefresh: actions.refreshUsage,
    onReset: actions.resetUsage,
  };
  const nativeMenu = (window as any).__CREW_APP_MENU__ === true;
  const panel = useSidebarPanel(routeHash(route), state.errorCount);
  const overlays = useOverlays(actions, panel.hideDrawer);
  useHistoryKeys(navigation);
  useFileDropGuard();
  const draggedSession = useRef<string | null>(null);
  const sidebarActions = useMemo<Actions>(
    () => ({
      ...actions,
      go: (r: Route) => {
        panel.hideDrawer();
        actions.go(r);
      },
    }),
    [actions],
  );
  return (
    <HistoryContext.Provider value={navigation}>
      <DrawerContext.Provider value={panel.drawerCtx}>
        <div
          className={`app ${panel.drawer ? "drawer-open" : ""}`}
          inert={overlays.navigating || undefined}
          style={{ "--sidebar-w": `${panel.sidebarW}px` } as CSSProperties}
        >
          <Sidebar
            state={state}
            seen={seen}
            actions={sidebarActions}
            sessions={sidebarSessions}
            dragRef={draggedSession}
            layout={sessionLayout}
            open={panel.drawer}
            hidden={panel.sidebarHidden}
            nativeMenu={nativeMenu}
            onImport={overlays.openImport}
            onNavigate={overlays.openNavigation}
            collapseControl={
              <button
                type="button"
                ref={panel.collapseButton}
                className="btn-icon sidebar-collapse"
                aria-label={panel.collapseLabel}
                title={panel.collapseLabel}
                aria-controls="sidebar"
                aria-expanded={true}
                onClick={panel.narrow ? panel.closeDrawer : panel.toggleSidebar}
              >
                <Icon d={panel.narrow ? CLOSE : LEFT_PANEL} size={18} />
              </button>
            }
          />
          {panel.drawer && <div className="drawer-backdrop" aria-hidden="true" onClick={panel.closeDrawer} />}
          {panel.sidebarHidden ? (
            <SidebarRail
              state={state}
              actions={actions}
              seen={seen}
              layout={sessionLayout}
              nativeMenu={nativeMenu}
              onImport={overlays.openImport}
              expand={
                <button
                  type="button"
                  ref={panel.expandButton}
                  className="btn-icon rail-expand"
                  aria-label="Expand sessions sidebar"
                  title="Expand sessions sidebar"
                  aria-controls="sidebar"
                  aria-expanded={false}
                  onClick={panel.toggleSidebar}
                >
                  <Icon d={LEFT_PANEL} size={18} />
                </button>
              }
            />
          ) : (
            <Resizer
              width={panel.sidebarW}
              min={180}
              max={480}
              initial={SIDEBAR_W}
              dir={1}
              cssVar="--sidebar-w"
              label="Resize the sessions sidebar"
              onWidth={panel.setSidebarW}
            />
          )}
          <div className="main" inert={panel.drawer || undefined}>
            <Banners state={state} onDismiss={actions.dismissError} />
            <RoutePage
              state={state}
              actions={actions}
              personal={personal}
              seen={seen}
              archived={sessionLayout.archived}
              markFor={markFor}
              draggedSession={draggedSession}
              onUsageAccount={setDraftUsageAccount}
            />
            <UsageBar {...usage} hostStatus={visibleHosts.map((id) => <HostStatusChip key={id} state={state} actions={actions} id={id} />)} />
          </div>
        </div>
        {overlays.navigating && (
          <NavigationPalette
            state={state}
            actions={actions}
            markFor={markFor}
            attention={attentionFor}
            onPick={overlays.pickNavigation}
            onClose={overlays.closeNavigation}
          />
        )}
        {overlays.importing && <ImportDialog state={state} actions={actions} onClose={overlays.closeImport} />}
        <SlackIcons state={state} actions={actions} />
      </DrawerContext.Provider>
    </HistoryContext.Provider>
  );
}
