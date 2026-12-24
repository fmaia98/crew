import { webHref } from "@/entities/message";
import { SlackBody, type watchedNotice } from "@/entities/slack";

function noticeLink(url: string): { href: string; label: string } | null {
  const href = webHref(url);
  if (!href) return null;
  try {
    const { hostname } = new URL(href);
    return { href, label: /(^|\.)slack\.com$/.test(hostname) ? "Open in Slack" : hostname };
  } catch {
    return null;
  }
}

export function WatchedNotice({ notice, names }: { notice: NonNullable<ReturnType<typeof watchedNotice>>; names: Record<string, string> }) {
  return (
    <div className="watched-notice">
      {notice.messages.map((m, i) => {
        const link = noticeLink(m.link);
        return (
          <div className="watched-message" key={m.ts || i}>
            <div className="watched-head">
              <strong>{m.from || "Someone"}</strong>
              {m.repeated > 0 && <span className="muted"> · the same words {m.repeated + 1} times</span>}
              {m.at && <span className="muted"> · {m.at}</span>}
              {link && (
                <a className="watched-link" href={link.href} target="_blank" rel="noopener noreferrer">
                  {link.label}
                </a>
              )}
            </div>
            <div className="slack-text watched-text">
              <SlackBody text={m.text} names={names} flat />
            </div>
          </div>
        );
      })}
      {notice.more && <p className="muted small watched-more">{notice.more}</p>}
    </div>
  );
}
