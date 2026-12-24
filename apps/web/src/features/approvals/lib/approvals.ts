import { agentOf } from "@/entities/agent";
import type { Agent, Item, SessionMeta, WaitingRequest } from "@/shared/api";

export interface PendingApproval {
  key: string;
  session: SessionMeta;
  request: WaitingRequest;
  agent?: Pick<Agent, "id" | "name">;
  fromSlack: boolean;
}

function mateOf<A extends Pick<Agent, "id" | "chat" | "previous" | "name">>(agents: A[], s: SessionMeta): A | undefined {
  return agentOf(agents, s) ?? (s.agent ? agents.find((a) => a.id === s.agent) : undefined);
}

export function pendingApprovals<A extends Pick<Agent, "id" | "chat" | "previous" | "name">>(
  sessions: Record<string, SessionMeta>,
  agents: A[],
): PendingApproval[] {
  const rows: PendingApproval[] = [];
  for (const session of Object.values(sessions)) {
    const requests = session.waiting?.length ? session.waiting : session.status === "needs_approval" ? [{ requestId: "", at: session.updatedAt }] : [];
    const agent = mateOf(agents, session);
    for (const request of requests) {
      rows.push({
        key: `${session.id}:${request.requestId}`,
        session,
        request,
        ...(agent ? { agent: { id: agent.id, name: agent.name } } : {}),
        fromSlack: !!agent && !!session.slackPlace,
      });
    }
  }
  return rows.sort((a, b) => Number(b.fromSlack) - Number(a.fromSlack) || a.request.at - b.request.at || a.key.localeCompare(b.key));
}

export const approvalCount = (sessions: Record<string, SessionMeta>, agents: Pick<Agent, "id" | "chat" | "previous" | "name">[]): number =>
  pendingApprovals(sessions, agents).length;

export function approvalItem(request: WaitingRequest, sending: boolean): Extract<Item, { kind: "approval" }> {
  return {
    kind: "approval",
    key: request.requestId,
    requestId: request.requestId,
    approvalKind: request.kind ?? "other",
    title: request.title ?? "",
    detail: request.detail ?? "",
    decision: null,
    ...(request.questions?.length ? { questions: request.questions } : {}),
    ...(sending ? { sending: true } : {}),
  };
}

export function waitedFor(at: number, now: number): string {
  const mins = Math.max(0, Math.round((now - at) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return mins % 60 && hours < 6 ? `${hours} h ${mins % 60} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

export function askedFor(request: WaitingRequest): string {
  if (request.kind === "slackAccess") return "Someone in Slack asks it to use its tools";
  if (request.questions?.length) return request.questions.length > 1 ? `${request.questions.length} questions` : "A question";
  if (request.kind === "command") return "Run a command";
  if (request.kind === "edit") return "Change files";
  if (!request.requestId) return "Waiting for you";
  return "Your approval";
}
