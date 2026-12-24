import { useState } from "react";
import { slackSource } from "@/entities/slack";
import { type Actions, hostName, hostOnline, type State } from "@/entities/yard";
import { ApprovalCard, approvalItem, askedFor, type PendingApproval, pendingApprovals, waitedFor } from "@/features/approvals";
import { hostOf } from "@/shared/api";
import { type Route, routeHash } from "@/shared/config";
import { useNow } from "@/shared/lib";
import { MenuButton } from "@/shared/ui";

function openRoute(row: PendingApproval, state: State): Route {
  const agent = row.agent && state.agents.find((a) => a.id === row.agent?.id);
  return agent && agent.chat === row.session.id ? { page: "agent", id: agent.id } : { page: "session", id: row.session.id };
}

function ApprovalRow({
  state,
  actions,
  row,
  now,
  sending,
  onSend,
}: {
  state: State;
  actions: Actions;
  row: PendingApproval;
  now: number;
  sending: boolean;
  onSend(): void;
}) {
  const { session, request } = row;
  const host = hostOf(session);
  const online = state.connected && hostOnline(state, host);
  const place = state.slack?.places?.find((p) => p.sessionId === session.id);
  const source = row.fromSlack ? slackSource(state, session, place) : undefined;
  const open = routeHash(openRoute(row, state));
  const who = row.agent?.name ?? session.title;
  const where = row.agent
    ? (place?.name ?? (session.id === state.agents.find((a) => a.id === row.agent?.id)?.chat ? "Its conversation" : session.title))
    : undefined;
  const asker = session.engine === "codex" ? "Codex" : session.engine === "claude" ? "Claude" : "The mate";
  return (
    <li className="approval-entry" aria-label={`${who}: ${askedFor(request)}`}>
      <div className="approval-entry-head">
        <div className="approval-entry-who">
          <strong>
            <a href={open}>{who}</a>
          </strong>
          {where && <span className="small muted">{where}</span>}
          {host !== "local" && <span className="small muted">on {hostName(state, host)}</span>}
        </div>
        <span className="small warn" title={new Date(request.at).toLocaleString()}>
          Waiting {waitedFor(request.at, now)}
        </span>
      </div>
      <div className="row approval-entry-links">
        <a className="session-pr-link" href={open}>
          Open conversation
        </a>
        {source && (
          <a className="session-pr-link" href={source} target={source.startsWith("#") ? undefined : "_blank"} rel="noreferrer">
            Open in Slack
          </a>
        )}
        {request.reminders ? <span className="small muted">Reminded {request.reminders === 1 ? "once" : `${request.reminders} times`}</span> : null}
      </div>
      {request.requestId ? (
        online ? (
          <ApprovalCard
            item={approvalItem(request, sending)}
            asker={row.agent?.name ?? asker}
            onDecide={(requestId, decision, answers) => {
              onSend();
              actions.approve(session.id, requestId, decision, answers);
            }}
          />
        ) : (
          <div className="small muted">{hostName(state, host)} is offline: answer it once it is back.</div>
        )
      ) : (
        <div className="small muted">This host runs an older Crew: open the conversation to answer it.</div>
      )}
    </li>
  );
}

export function ApprovalsPage({ state, actions }: { state: State; actions: Actions }) {
  const now = useNow(30_000);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const rows = pendingApprovals(state.sessions, state.agents);
  return (
    <div className="hosts">
      <header className="bar">
        <MenuButton />
        <h1>Approvals</h1>
      </header>
      <div className="scroll">
        <main className="focused-page">
          <p className="muted small approvals-intro">
            Everything a session or a mate waits on you for: commands and edits to allow, questions, and people in Slack who called a mate. A mate with its own
            Slack app also tells you in a Slack DM, and again after 15 minutes and every hour while it waits.
          </p>
          {rows.length > 0 ? (
            <ul className="approval-list">
              {rows.map((row) => (
                <ApprovalRow
                  key={row.key}
                  state={state}
                  actions={actions}
                  row={row}
                  now={now}
                  sending={sent.has(row.key)}
                  onSend={() => setSent((s) => new Set(s).add(row.key))}
                />
              ))}
            </ul>
          ) : (
            <div className="focused-empty" role="status">
              Nothing waits on you.
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
