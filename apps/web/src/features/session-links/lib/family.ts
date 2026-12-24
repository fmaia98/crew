import { hostOf, type SessionMeta } from "@/shared/api";

function ancestors(session: SessionMeta, sessions: Record<string, SessionMeta>): string[] {
  const ids: string[] = [];
  const seen = new Set([session.id]);
  let id = session.parent;
  while (id && sessions[id] && !seen.has(id)) {
    ids.push(id);
    seen.add(id);
    id = sessions[id].parent;
  }
  return ids;
}

export function family(session: SessionMeta, sessions: Record<string, SessionMeta>): SessionMeta[] {
  const ordered = Object.values(sessions).sort((a, b) => a.createdAt - b.createdAt);
  const byKey = new Map(ordered.flatMap((s) => (s.handoffKey ? ([[s.handoffKey, s]] as const) : [])));
  const links = new Map<string, SessionMeta[]>();
  const add = (from: string, to: SessionMeta) => {
    const matches = links.get(from);
    if (matches) matches.push(to);
    else links.set(from, [to]);
  };
  for (const candidate of ordered) {
    if (candidate.parent) add(candidate.parent, candidate);
    const source = candidate.handoffFrom && byKey.get(candidate.handoffFrom);
    if (source) {
      add(source.id, candidate);
      add(candidate.id, source);
    }
  }
  const seen = new Set<string>();
  const result: SessionMeta[] = [];
  const visit = (current: SessionMeta) => {
    if (seen.has(current.id)) return;
    seen.add(current.id);
    result.push(current);
    for (const next of links.get(current.id) ?? []) {
      const root = ancestors(next, sessions).at(-1);
      if (root) visit(sessions[root]);
      visit(next);
    }
  };
  const root = ancestors(session, sessions).at(-1);
  visit(root ? sessions[root] : session);
  return result;
}

export function relationship(session: SessionMeta, linked: SessionMeta) {
  if (session.id === linked.id) return "Current";
  if (session.handoffFrom && session.handoffFrom === linked.handoffKey) return "Handover source";
  if (session.handoffKey && session.handoffKey === linked.handoffFrom) return "Handover continuation";
  if (session.parent === linked.id) return "Parent";
  if (linked.parent === session.id) return "Child";
}

export function canLinkSession(child: SessionMeta, parent: SessionMeta, sessions: Record<string, SessionMeta>) {
  return (
    child.id !== parent.id &&
    child.parent !== parent.id &&
    child.kind !== "design" &&
    !child.agent &&
    !parent.agent &&
    hostOf(child) === hostOf(parent) &&
    !ancestors(parent, sessions).includes(child.id)
  );
}
