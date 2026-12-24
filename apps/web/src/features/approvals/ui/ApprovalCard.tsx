import type { Item } from "@/shared/api";
import { CopyButton } from "@/shared/ui";
import type { OnDecide } from "../model/decide";
import { QuestionCard } from "./QuestionCard";

export function ApprovalCard({ item, onDecide, asker }: { item: Extract<Item, { kind: "approval" }>; onDecide: OnDecide; asker?: string }) {
  if (item.questions?.length) return <QuestionCard item={item} questions={item.questions} onDecide={onDecide} asker={asker ?? "The mate"} />;
  const slackAccess = item.approvalKind === "slackAccess";
  return (
    <div className="approval">
      <div className="approval-title">
        {slackAccess ? "Approve tool access for this Slack request?" : item.approvalKind === "command" ? "Allow this command?" : "Allow this?"}
      </div>
      <div className="approval-what-row">
        {slackAccess ? <span className="approval-what">{item.title}</span> : <code className="approval-what">{item.title}</code>}
        {item.approvalKind === "command" && item.title.trim() && <CopyButton text={item.title} label="Copy command" />}
      </div>
      {item.detail && <div className="muted small">{item.detail}</div>}
      {slackAccess && item.decision === null && !item.unanswered && (
        <div className="muted small">Always allow approves this request and grants Plan only for future requests to this mate.</div>
      )}
      {item.decision === null && !item.unanswered ? (
        <div className="row">
          <button type="button" className="btn-primary" disabled={item.sending} onClick={() => onDecide(item.requestId, "allow")}>
            {slackAccess ? "Approve once" : "Allow once"}
          </button>
          <button type="button" className="btn" disabled={item.sending} onClick={() => onDecide(item.requestId, "allow_always")}>
            {slackAccess ? `Always allow ${item.detail}` : "Always allow"}
          </button>
          <button type="button" className="btn-text" disabled={item.sending} onClick={() => onDecide(item.requestId, "deny")}>
            Deny
          </button>
        </div>
      ) : (
        <div className="muted small">
          {item.decision === null
            ? "Not answered before the turn ended"
            : item.decision === "deny"
              ? "Denied"
              : item.decision === "allow_always"
                ? "Always allowed"
                : "Allowed"}
        </div>
      )}
    </div>
  );
}
