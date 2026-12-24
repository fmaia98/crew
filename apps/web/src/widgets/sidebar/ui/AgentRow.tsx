import { type ReactNode, useState } from "react";
import {
  AgentAvatar,
  activePlaces,
  agentHost,
  agentStatus,
  conversationOf,
  mateThreads,
  placeKind,
  placeLabel,
  placeRoute,
  threadPreview,
  threadTitle,
} from "@/entities/agent";
import { runTime } from "@/entities/automation";
import { ROW_LABEL, RowMark, type RowState, rowState, type useSeen } from "@/entities/session";
import { type Actions, hostName, hostOnline, type State } from "@/entities/yard";
import type { Agent, SlackPlace } from "@/shared/api";
import type { Route } from "@/shared/config";
import { CHEVRON_RIGHT, Icon } from "@/shared/ui";
import type { SidebarReadAction } from "./SidebarPlacementMenu";

export function agentRowInfo(state: State, agent: Agent, seen: ReturnType<typeof useSeen>) {
  const host = agentHost(agent);
  const online = host === "local" || hostOnline(state, host);
  const chat = conversationOf(agent, state.sessions);
  const status = agentStatus(agent, state.sessions, Date.now(), chat ? seen.seenAt(chat.id) : Infinity, online ? undefined : hostName(state, host));
  const asks = !!(agent.request?.cwd || agent.request?.permission || agent.request?.slack) || !!chat?.needsYou;
  const unread = !!chat && seen.isUnread(chat.id);
  const mark: RowState = !chat ? (online ? "idle" : "offline") : asks && online ? "approval" : rowState(chat, seen.seenAt(chat.id), online, unread);
  const where = host === "local" ? "" : `On ${hostName(state, host)}`;
  const detail = [agent.about, where, asks ? "Asks you for something" : unread ? "Unread" : status.text].filter(Boolean).join(" · ");
  return { host, online, chat, asks, unread, mark, where, detail };
}

export function AgentRow({
  state,
  actions,
  agent,
  active,
  seen,
  menu,
  route,
}: {
  route: Route;
  state: State;
  actions: Actions;
  agent: Agent;
  active: boolean;
  seen: ReturnType<typeof useSeen>;
  menu(read?: SidebarReadAction): ReactNode;
}) {
  const { online, chat, asks, unread, mark, where, detail } = agentRowInfo(state, agent, seen);
  const threads = mateThreads(activePlaces(state, agent), agent.id);
  const threadCount = `${threads.length} Slack ${threads.length === 1 ? "thread" : "threads"}`;
  const current = route.page === "session" ? route.id : undefined;
  const [view, setView] = useState<"closed" | "recent" | "all">("closed");
  const open = view !== "closed" && threads.length > 0;
  const selected = current && threads.some((place) => place.sessionId === current);
  const marked = unread || mark === "answered";
  return (
    <>
      <div className={`session-item agent-item${threads.length ? " has-threads" : ""}`}>
        {threads.length > 0 && (
          <button
            type="button"
            className="agent-thread-toggle"
            aria-expanded={open}
            aria-label={`${threadCount} for ${agent.name}`}
            title={`${open ? "Hide" : "Show"} ${threadCount}`}
            onClick={() => setView(open ? "closed" : "recent")}
          >
            <span className={`tool-chevron ${open ? "open" : ""}`}>
              <Icon d={CHEVRON_RIGHT} size={12} />
            </span>
          </button>
        )}
        <button
          type="button"
          className={`session-row agent-row ${active || (!open && selected) ? "active" : ""} ${online ? "" : "offline"} ${mark === "answered" || mark === "unread" ? "unread" : ""}`}
          title={detail}
          onClick={() => {
            if (chat) seen.markRead(chat.id);
            actions.go({ page: "agent", id: agent.id });
          }}
        >
          <span className="row-engine row-agent-face">
            <AgentAvatar agent={agent} size="sm" busy={mark === "working"} />
            <RowMark state={mark} />
          </span>
          <span className="session-text">
            <span className="session-title">{agent.name}</span>
            <span className="sr-only">
              {" · "}
              <span className={`row-status row-status-${mark}`}>{asks ? "Asks you for something" : ROW_LABEL[mark]}</span>
              {where && ` · ${where}`}
            </span>
          </span>
        </button>
        {menu(
          chat
            ? {
                marked,
                toggle: () => (marked ? seen.markRead(chat.id) : seen.markUnread(chat.id)),
              }
            : undefined,
        )}
      </div>
      {open && (
        <MateThreadList
          agent={agent}
          threads={threads}
          current={current}
          actions={actions}
          all={view === "all"}
          toggle={() => setView(view === "all" ? "recent" : "all")}
        />
      )}
    </>
  );
}

function MateThreadList({
  agent,
  threads,
  current,
  actions,
  all,
  toggle,
}: {
  agent: Agent;
  threads: SlackPlace[];
  current?: string;
  actions: Actions;
  all: boolean;
  toggle(): void;
}) {
  const recent = threadPreview(threads, current);
  const more = threads.length - recent.length;
  return (
    <div className="agent-threads" role="group" aria-label={`${agent.name}'s Slack threads`}>
      {(all ? threads : recent).map((place) => {
        const to = placeRoute(place);
        if (!to) return null;
        const { subject, channel } = threadTitle(place);
        const active = current === place.sessionId;
        return (
          <button
            type="button"
            key={place.sessionId}
            className={`agent-thread ${active ? "active" : ""}`}
            aria-current={active ? "page" : undefined}
            title={placeLabel(place)}
            onClick={() => actions.go(to)}
          >
            <span className="agent-thread-name">{subject}</span>
            <span className="agent-thread-meta">
              <span className="agent-thread-channel">{channel ?? placeKind(place) ?? "Slack"}</span>
              <time dateTime={new Date(place.at).toISOString()}>{runTime(place.at, Date.now())}</time>
            </span>
          </button>
        );
      })}
      {more > 0 && (
        <button type="button" className="agent-thread-more" aria-expanded={all} onClick={toggle}>
          {all ? "Show fewer" : `Show ${more} more`}
        </button>
      )}
    </div>
  );
}
