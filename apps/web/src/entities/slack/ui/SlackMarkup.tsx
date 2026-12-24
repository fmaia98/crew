import { Fragment, type ReactNode } from "react";
import { mentionName, parseSlack, type SlackNode, unflattenMentions } from "../lib/slackText";

export function SlackBody({ text, names, flat }: { text: string; names: Record<string, string>; flat?: boolean }) {
  const nodes = parseSlack(text);
  return <>{render(flat ? unflattenMentions(nodes) : nodes, names)}</>;
}

export function render(nodes: SlackNode[], names: Record<string, string>): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return <Fragment key={i}>{n.text}</Fragment>;
      case "bold":
        return <strong key={i}>{render(n.children, names)}</strong>;
      case "italic":
        return <em key={i}>{render(n.children, names)}</em>;
      case "strike":
        return <s key={i}>{render(n.children, names)}</s>;
      case "code":
        return <code key={i}>{n.text}</code>;
      case "pre":
        return (
          <pre key={i} className="slack-pre">
            {n.text}
          </pre>
        );
      case "quote":
        return (
          <blockquote key={i} className="slack-quote">
            {render(n.children, names)}
          </blockquote>
        );
      case "link":
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
            {render(n.children, names)}
          </a>
        );
      case "mention": {
        if (n.flat && !names[n.id]) return <Fragment key={i}>{`@${n.id}`}</Fragment>;
        return (
          <span key={i} className="slack-mention" title={n.kind === "user" && !names[n.id] ? `A Slack member (${n.id})` : undefined}>
            {n.kind === "user" ? `@${mentionName(n.id, n.label, names)}` : n.label}
          </span>
        );
      }
      case "emoji":
        return (
          <span key={i} title={`:${n.name}:`}>
            {n.char ?? `:${n.name}:`}
          </span>
        );
    }
  });
}
