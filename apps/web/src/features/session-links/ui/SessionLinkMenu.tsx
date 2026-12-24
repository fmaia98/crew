import { useState } from "react";
import { ENGINE_NAME, EngineIcon } from "@/entities/engine";
import type { Actions } from "@/entities/yard";
import { hostOf, type SessionMeta } from "@/shared/api";
import { canLinkSession, family, relationship } from "../lib/family";

function SessionLink({ session, detail, host, onClick }: { session: SessionMeta; detail?: string; host?: string; onClick(): void }) {
  const labels = [ENGINE_NAME[session.engine], detail, host, session.archived ? "Archived" : undefined].filter(Boolean).join(" · ");
  return (
    <button type="button" className="picker-item menu-item session-link" role="menuitem" onClick={onClick}>
      <EngineIcon engine={session.engine} />
      <span className="session-link-label">
        <span className="menu-label">{session.title}</span>
        <small className="muted">{labels}</small>
      </span>
    </button>
  );
}

export function SessionLinkMenu({
  session,
  sessions,
  actions,
  online,
  close,
  back,
  hostName,
}: {
  session: SessionMeta;
  sessions: Record<string, SessionMeta>;
  actions: Actions;
  online: boolean;
  close(): void;
  back?(): void;
  hostName(id: string): string;
}) {
  const [choosingParent, setChoosingParent] = useState(false);
  const [query, setQuery] = useState("");
  const linked = choosingParent ? [] : family(session, sessions).filter((s) => s.id !== session.id);
  const showHosts = linked.some((s) => hostOf(s) !== hostOf(session));
  const candidates = choosingParent
    ? Object.values(sessions)
        .filter(
          (s) => canLinkSession(session, s, sessions) && `${s.title} ${ENGINE_NAME[s.engine]}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 30)
    : [];

  return choosingParent ? (
    <>
      <div className="row-menu-form">
        <input
          className="field"
          autoFocus
          aria-label="Find a parent session"
          placeholder="Find a parent session"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {candidates.map((s) => (
        <SessionLink
          key={s.id}
          session={s}
          onClick={() => {
            actions.linkSession(session.id, s.id);
            close();
          }}
        />
      ))}
      {!candidates.length && <div className="row-menu-note">No matching sessions on this host.</div>}
      <button type="button" className="picker-item menu-item" role="menuitem" onClick={() => setChoosingParent(false)}>
        Back to linked sessions
      </button>
    </>
  ) : (
    <>
      <div className="row-menu-note">Linked sessions</div>
      {linked.map((s) => (
        <SessionLink
          key={s.id}
          session={s}
          detail={relationship(session, s)}
          host={showHosts ? hostName(hostOf(s)) : undefined}
          onClick={() => {
            close();
            actions.go({ page: "session", id: s.id });
          }}
        />
      ))}
      {linked.length > 0 && <div className="menu-divider" />}
      {online && (
        <button
          type="button"
          className="picker-item menu-item"
          role="menuitem"
          onClick={() => {
            close();
            actions.go({ page: "new", parent: session.id });
          }}
        >
          New linked session
        </button>
      )}
      {online && session.kind !== "design" && (
        <>
          <button
            type="button"
            className="picker-item menu-item"
            role="menuitem"
            onClick={() => {
              setQuery("");
              setChoosingParent(true);
            }}
          >
            {session.parent ? "Change parent session…" : "Link to a parent session…"}
          </button>
          {session.parent && (
            <button
              type="button"
              className="picker-item menu-item"
              role="menuitem"
              onClick={() => {
                actions.linkSession(session.id, null);
                close();
              }}
            >
              Unlink from parent
            </button>
          )}
          {session.handoffFrom && (
            <button
              type="button"
              className="picker-item menu-item"
              role="menuitem"
              onClick={() => {
                actions.unlinkHandover(session.id);
                close();
              }}
            >
              Unlink handover
            </button>
          )}
        </>
      )}
      {back && (
        <button type="button" className="picker-item menu-item" role="menuitem" onClick={back}>
          Back
        </button>
      )}
    </>
  );
}
