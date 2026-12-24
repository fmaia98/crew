import { useEffect, useState } from "react";
import { agentHost } from "@/entities/agent";
import { queueWait, resourceText } from "@/entities/host";
import { prLink, shortLabel } from "@/entities/pull-request";
import { STATUS_LABEL } from "@/entities/session";
import { slackSource } from "@/entities/slack";
import { type Actions, hostOnline, type State } from "@/entities/yard";
import { hostOf, type SessionMeta, type SlackPlace } from "@/shared/api";
import { routeHash } from "@/shared/config";
import { useNow } from "@/shared/lib";
import { MenuButton } from "@/shared/ui";
import { AgentsPage } from "./AgentsPage";

function CreatedPrs({ actions, session, online }: { actions: Actions; session: SessionMeta; online: boolean }) {
  const [result, setResult] = useState<string[] | { error: string }>();
  const { id, turnEndedAt } = session;
  useEffect(() => {
    if (!online) return;
    let current = true;
    void actions.createdPrs(id).then((links) => {
      if (current) setResult(links);
    });
    return () => {
      current = false;
    };
  }, [actions, id, online, turnEndedAt]);

  if (!result) return online ? <span className="small muted">Checking for pull requests…</span> : null;
  if (!Array.isArray(result))
    return (
      <span className="small muted" title={result.error}>
        Pull requests unavailable
      </span>
    );
  if (!result.length) return null;
  return (
    <div className="row" aria-label="Pull requests opened by this session">
      {result.map((url) => {
        const link = prLink(url);
        return (
          link && (
            <a key={link.url} className="session-pr-link" href={link.url} target="_blank" rel="noreferrer">
              {shortLabel(link)}
            </a>
          )
        );
      })}
    </div>
  );
}

function SlackSessionRow({ state, actions, session, place, now }: { state: State; actions: Actions; session: SessionMeta; place?: SlackPlace; now: number }) {
  const [starting, setStarting] = useState(false);
  const hostId = hostOf(session);
  const online = state.connected && hostOnline(state, hostId);
  const host = online ? state.host[hostId] : undefined;
  const usage = host?.sessions?.find((row) => row.id === session.id);
  const queued = session.status === "queued";
  useEffect(() => {
    setStarting(false);
  }, [queued, online, state.errorCount]);
  const busy = session.status === "running" || !!session.background?.length;
  const wait = queueWait(session, now);
  const stuck = wait?.stuck;
  const reason = host?.pressure || host?.queued?.find((row) => row.id === session.id)?.reason;
  const source = slackSource(state, session, place);
  const title = place?.name ?? session.title;
  const open = routeHash({ page: "session", id: session.id });

  return (
    <li className="focused-session-row agent-session-row">
      <div className="focused-session-identity">
        <strong>
          <a href={open}>{title}</a>
        </strong>
        {source && (
          <a className="session-pr-link" href={source} target={source.startsWith("#") ? undefined : "_blank"} rel="noreferrer">
            Open in Slack
          </a>
        )}
        {queued && <span className={stuck ? "small warn" : "small muted"}>{reason ?? "Waiting for host capacity"}</span>}
        {session.priorityPressure && <span className="small warn">Started under pressure · {session.priorityPressure}</span>}
        {!queued && <CreatedPrs actions={actions} session={session} online={online} />}
      </div>
      <div className="agent-session-status">
        <span className={stuck || session.status === "needs_approval" ? "focused-session-state warn" : "focused-session-state muted"}>
          <span className={`dot dot-${session.status}`} />
          {busy && session.status === "idle" ? "Running" : STATUS_LABEL[session.status]}
          {stuck && " · Stuck"}
          {session.archived && " · Archived"}
          {!online && " · Offline"}
        </span>
        {wait && <span className="muted small">{wait.text}</span>}
      </div>
      <span className="focused-session-resources muted small">
        {usage ? resourceText(usage) : host?.sessions ? "No measured processes" : "Usage unavailable"}
      </span>
      <div className="row agent-session-actions" aria-label={`Actions for ${title}`}>
        {queued && (
          <button
            type="button"
            className="btn"
            disabled={starting || !online || !host?.queued?.some((row) => row.id === session.id)}
            onClick={() => {
              setStarting(true);
              actions.startNow(session.id);
            }}
          >
            Start anyway
          </button>
        )}
        {(busy || (session.status === "needs_approval" && !session.slackAccess)) && (
          <button type="button" className="btn" disabled={!online} onClick={() => actions.interrupt(session.id)}>
            Stop
          </button>
        )}
        <button type="button" className="btn" disabled={!online} onClick={() => actions.setPinned(session.id, !session.pinned)}>
          {session.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
        </button>
        <button type="button" className="btn" disabled={!online} onClick={() => actions.setArchived(session.id, !session.archived)}>
          {session.archived ? "Restore" : "Archive"}
        </button>
      </div>
    </li>
  );
}

export function AgentSessionsPage({ state, actions, id }: { state: State; actions: Actions; id: string }) {
  const now = useNow(1000);
  const [showArchived, setShowArchived] = useState(false);
  const agent = state.agents.find((row) => row.id === id);
  if (!agent) return <AgentsPage state={state} actions={actions} />;

  const places = new Map(state.slack?.places?.filter((place) => place.agentId === id).map((place) => [place.sessionId, place]));
  const list = Object.values(state.sessions)
    .filter(
      (session) =>
        hostOf(session) === agentHost(agent) && session.id !== agent.chat && ((session.agent === id && session.slackPlace) || places.has(session.id)),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const visible = list.filter((session) => showArchived || !session.archived);

  return (
    <div className="hosts">
      <header className="bar">
        <MenuButton />
        <h1>Slack sessions</h1>
      </header>
      <div className="scroll">
        <main className="focused-page">
          <div className="sessions-toolbar">
            <div>
              <button type="button" className="btn-text" onClick={() => actions.go({ page: "agents" })}>
                ← Manage agents
              </button>
              <h2>{agent.name}</h2>
            </div>
            {list.some((session) => session.archived) && (
              <label className="row">
                <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
                Show archived
              </label>
            )}
          </div>
          {visible.length > 0 ? (
            <ul className="focused-session-list agent-session-list">
              {visible.map((session) => (
                <SlackSessionRow key={session.id} state={state} actions={actions} session={session} place={places.get(session.id)} now={now} />
              ))}
            </ul>
          ) : (
            <div className="focused-empty" role="status">
              {list.length ? "All Slack sessions are archived." : "No Slack sessions yet."}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
