import type { CSSProperties } from "react";
import { parseSlack, render } from "@/entities/slack";
import type { SlackAttachment } from "@/shared/api";

export function Attachment({ a, users }: { a: SlackAttachment; users: Record<string, string> }) {
  const color =
    a.color === "good"
      ? "var(--ok)"
      : a.color === "warning"
        ? "var(--warn)"
        : a.color === "danger"
          ? "var(--bad-ink)"
          : a.color && /^#[0-9a-f]{6}$/i.test(a.color)
            ? a.color
            : undefined;
  const link = a.titleLink && /^https?:\/\//i.test(a.titleLink) ? a.titleLink : null;
  return (
    <>
      {a.pretext && <div className="slack-text">{render(parseSlack(a.pretext), users)}</div>}
      <div className="slack-attachment" style={color ? ({ "--bar": color } as CSSProperties) : undefined}>
        {a.author && <div className="slack-attachment-author">{a.author}</div>}
        {a.title && (
          <div className="slack-attachment-title">
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer">
                {render(parseSlack(a.title), users)}
              </a>
            ) : (
              render(parseSlack(a.title), users)
            )}
          </div>
        )}
        {a.text && <div className="slack-text">{render(parseSlack(a.text), users)}</div>}
        {a.fields && a.fields.length > 0 && (
          <dl className="slack-fields">
            {a.fields.map((f, i) => (
              <div key={i} className={f.short ? "short" : ""}>
                {f.title && <dt>{f.title}</dt>}
                <dd className="slack-text">{render(parseSlack(f.value), users)}</dd>
              </div>
            ))}
          </dl>
        )}
        {a.footer && <div className="slack-attachment-footer muted small">{a.footer}</div>}
      </div>
    </>
  );
}
