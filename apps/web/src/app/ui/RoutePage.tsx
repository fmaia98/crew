import type { RefObject } from "react";
import { PeekScope } from "@/entities/pull-request";
import type { useSeen } from "@/entities/session";
import type { Actions, State } from "@/entities/yard";
import { MobileSetupButton } from "@/features/mobile-setup";
import { AgentView } from "@/pages/agent";
import { AgentForm } from "@/pages/agent-form";
import { AgentSessionsPage, AgentsPage, NewAgentRedirect } from "@/pages/agents";
import { ApprovalsPage } from "@/pages/approvals";
import { ArchivedSessionsPage } from "@/pages/archived-sessions";
import { AutomationForm, AutomationsPage } from "@/pages/automations";
import { ConnectorsPage } from "@/pages/connectors";
import { Hosts } from "@/pages/hosts";
import { NewSession } from "@/pages/new-session";
import { ReviewPage } from "@/pages/review";
import { SessionsPage } from "@/pages/sessions";
import { SettingsPage } from "@/pages/settings";
import { SlackConversationPage } from "@/pages/slack";
import { SubscriptionsPage } from "@/pages/subscriptions";
import type { SessionMeta } from "@/shared/api";
import { Icon, MenuButton, PLUG } from "@/shared/ui";
import { SessionView } from "@/widgets/session-view";

export function RoutePage({
  state,
  actions,
  personal,
  seen,
  archived,
  markFor,
  draggedSession,
  onUsageAccount,
}: {
  state: State;
  actions: Actions;
  personal: boolean;
  seen: ReturnType<typeof useSeen>;
  archived: SessionMeta[];
  markFor: Parameters<typeof SlackConversationPage>[0]["markFor"];
  draggedSession: RefObject<string | null>;
  onUsageAccount: Parameters<typeof NewSession>[0]["onUsageAccount"];
}) {
  const { route } = state;
  return (
    <>
      {route.page === "new" && (
        <>
          <header className="bar new-bar">
            <MenuButton />
            <h2 className="label-narrow">New session</h2>
            <span className="spacer" />
            <button type="button" className="btn-icon new-connectors-shortcut" aria-label="Connectors" onClick={() => actions.go({ page: "connectors" })}>
              <Icon d={PLUG} size={17} />
            </button>
            <MobileSetupButton mobile={state.mobile} hostMobile={state.hostMobile} open={() => actions.go({ page: "hosts" })} />
          </header>
          {route.parent && !state.sessions[route.parent] ? (
            <p className="new muted">{state.connected ? "Parent session unavailable." : "Loading parent session…"}</p>
          ) : (
            <NewSession
              key={route.parent ?? "new"}
              parent={route.parent ? state.sessions[route.parent] : undefined}
              state={state}
              actions={actions}
              onUsageAccount={onUsageAccount}
            />
          )}
        </>
      )}
      {route.page === "agents" && <AgentsPage state={state} actions={actions} />}
      {route.page === "agent" &&
        (state.agents.some((a) => a.id === route.id) ? (
          <AgentView state={state} actions={actions} id={route.id} />
        ) : (
          <AgentsPage state={state} actions={actions} />
        ))}
      {route.page === "agentSessions" && <AgentSessionsPage key={route.id} state={state} actions={actions} id={route.id} />}
      {route.page === "agentEdit" &&
        (route.id === "new" ? (
          <NewAgentRedirect state={state} actions={actions} />
        ) : state.agents.some((a) => a.id === route.id) ? (
          <AgentForm key={route.id} state={state} actions={actions} id={route.id} />
        ) : (
          <AgentsPage state={state} actions={actions} />
        ))}
      {route.page === "hosts" && <Hosts state={state} actions={actions} />}
      {route.page === "subscriptions" && <SubscriptionsPage state={state} actions={actions} />}
      {route.page === "sessions" && <SessionsPage state={state} actions={actions} />}
      {route.page === "archivedSessions" && <ArchivedSessionsPage state={state} actions={actions} seen={seen} sessions={archived} />}
      {route.page === "settings" && <SettingsPage state={state} actions={actions} />}
      {route.page === "automations" && <AutomationsPage state={state} actions={actions} />}
      {route.page === "approvals" && <ApprovalsPage state={state} actions={actions} />}
      {route.page === "slack" && !personal && state.slack && (
        <button type="button" className="btn" onClick={() => actions.go({ page: "agents" })}>
          Open mates
        </button>
      )}
      {route.page === "slack" && personal && (
        <SlackConversationPage
          key={`${route.team}/${route.channel}`}
          state={state}
          actions={actions}
          team={route.team}
          channel={route.channel}
          thread={route.thread}
          focus={route.focus}
          work={route.work}
          markFor={markFor}
          renderWork={(meta) => (
            <PeekScope sessionId={meta.id} peek={actions.peekPr}>
              <SessionView key={meta.id} meta={meta} state={state} actions={actions} embedded />
            </PeekScope>
          )}
        />
      )}
      {route.page === "connectors" && <ConnectorsPage state={state} actions={actions} />}
      {route.page === "automation" &&
        (route.id === "new" || state.automations[route.host]?.some((a) => a.id === route.id) ? (
          <AutomationForm key={`${route.host}/${route.id}`} state={state} actions={actions} host={route.host} id={route.id} />
        ) : (
          <AutomationsPage state={state} actions={actions} />
        ))}
      {route.page === "review" && state.sessions[route.id] && (
        <ReviewPage key={route.id} meta={state.sessions[route.id]} state={state} actions={actions} menu={<MenuButton />} />
      )}
      {route.page === "session" && state.sessions[route.id] && (
        <PeekScope sessionId={route.id} peek={actions.peekPr}>
          <SessionView key={route.id} meta={state.sessions[route.id]} state={state} actions={actions} draggedSession={draggedSession} />
        </PeekScope>
      )}
    </>
  );
}
