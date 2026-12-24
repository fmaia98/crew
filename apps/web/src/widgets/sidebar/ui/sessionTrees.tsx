import { Fragment, type ReactNode } from "react";
import type { SessionMeta } from "@/shared/api";

export function sessionTrees(sessions: SessionMeta[], row: (session: SessionMeta) => ReactNode, all?: Record<string, SessionMeta>) {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const handoverSources = new Map<string, string>();
  for (const session of Object.values(all ?? {})) {
    if (session.handoffKey) handoverSources.set(session.handoffKey, session.id);
  }
  const parentOf = (session: SessionMeta) => session.parent ?? (session.handoffFrom ? handoverSources.get(session.handoffFrom) : undefined);
  const manualParents = new Map<string, string>();
  const inferredParents = new Map<string, string>();
  for (const session of sessions) {
    const followsParent = !!all && !session.archived && !session.pinned && !session.group;
    let parentId = parentOf(session);
    let manual = !!session.parent;
    if (followsParent) {
      const seen = new Set([session.id]);
      while (parentId && !byId.has(parentId) && all[parentId]?.archived && !seen.has(parentId)) {
        seen.add(parentId);
        const skipped = all[parentId];
        manual &&= !!skipped.parent;
        parentId = parentOf(skipped);
      }
    }
    const parent = parentId ? byId.get(parentId) : undefined;
    if (
      !parent ||
      parent.id === session.id ||
      !!parent.archived !== !!session.archived ||
      (!(followsParent && parent.pinned) && (!!parent.pinned !== !!session.pinned || (parent.group ?? "") !== (session.group ?? "")))
    )
      continue;
    const candidates = manual ? manualParents : inferredParents;
    candidates.set(session.id, parent.id);
  }

  const parents = new Map<string, string>();
  for (const [child, parent] of [...manualParents, ...inferredParents]) {
    let ancestor: string | undefined = parent;
    while (ancestor && ancestor !== child) ancestor = parents.get(ancestor);
    if (ancestor !== child) parents.set(child, parent);
  }
  const children = new Map<string, SessionMeta[]>();
  for (const session of sessions) {
    const parent = parents.get(session.id);
    if (!parent) continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(session);
    children.set(parent, siblings);
  }
  const tree = (session: SessionMeta): ReactNode => {
    const subsessions = children.get(session.id);
    return subsessions?.length ? (
      <Fragment key={session.id}>
        {row(session)}
        <div
          className="session-children"
          role="group"
          aria-label={subsessions.every((child) => child.kind === "design") ? `Designs for ${session.title}` : `Linked sessions for ${session.title}`}
        >
          {subsessions.map(tree)}
        </div>
      </Fragment>
    ) : (
      row(session)
    );
  };
  const roots = (section: SessionMeta[]) => section.filter((session) => !parents.has(session.id));
  const members = (section: SessionMeta[]): SessionMeta[] => section.flatMap((session) => [session, ...members(children.get(session.id) ?? [])]);
  return { roots, tree, members };
}
