import type { useSeen } from "@/entities/session";
import type { Actions, State } from "@/entities/yard";
import type { SessionMeta } from "@/shared/api";
import { MenuButton } from "@/shared/ui";
import { SessionRow, sessionTrees } from "@/widgets/sidebar";

export function ArchivedSessionsPage({
  state,
  actions,
  seen,
  sessions,
}: {
  state: State;
  actions: Actions;
  seen: ReturnType<typeof useSeen>;
  sessions: SessionMeta[];
}) {
  const { roots, tree } = sessionTrees(sessions, (session) => (
    <SessionRow
      key={session.id}
      state={state}
      actions={actions}
      session={session}
      groups={[]}
      active={false}
      seenAt={seen.seenAt(session.id)}
      unread={seen.isUnread(session.id)}
      onUnread={() => seen.markUnread(session.id)}
      onRead={() => seen.markRead(session.id)}
    />
  ));
  return (
    <div className="hosts">
      <header className="bar">
        <MenuButton />
        <h1>Archived sessions</h1>
      </header>
      <div className="scroll">
        <main className="focused-page">
          {sessions.length ? (
            <div className="archived-session-list">{roots(sessions).map(tree)}</div>
          ) : (
            <div className="focused-empty" role="status">
              No archived sessions.
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
