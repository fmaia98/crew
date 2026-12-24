import { useState } from "react";
import { emojiChar, parseSlack, render } from "@/entities/slack";
import type { SlackMessage } from "@/shared/api";
import { Attachment } from "./Attachment";
import { SlackFace } from "./SlackFace";
import { type FetchFile, FileView } from "./SlackFile";

const QUICK = ["thumbsup", "white_check_mark", "eyes"];
const MORE = ["joy", "pray", "tada", "heart", "fire", "raised_hands"];

export function MessageRow({
  m,
  focused,
  head,
  root,
  name,
  face,
  users,
  me,
  onThread,
  react,
  file,
  picked,
  onPick,
}: {
  m: SlackMessage;
  focused: boolean;
  head: boolean;
  root: boolean;
  name: string;
  face?: string;
  users: Record<string, string>;
  me: string;
  onThread?: (ts: string) => void;
  react(ts: string, name: string, add: boolean): Promise<{ error?: string }>;
  file?: FetchFile;
  picked: boolean;
  onPick(): void;
}) {
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appPost = (!me || m.user !== me) && !!(m.icon || m.subtype === "bot_message");
  const toggle = async (r: string, add: boolean) => {
    setMore(false);
    const res = await react(m.ts, r, add);
    setError(res.error ?? null);
  };
  return (
    <div
      className={`slack-message ${head ? "slack-message-head" : ""} ${root ? "slack-thread-root" : ""} ${picked ? "picked" : ""} ${focused ? "slack-message-focused" : ""}`}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, a")) onPick();
      }}
    >
      <span className="slack-gutter">
        {head ? <SlackFace name={name} src={appPost ? m.icon || face : face} /> : <span className="slack-time-hover">{clock(m.ts)}</span>}
      </span>
      <div className="slack-content">
        {head && (
          <div className="slack-author">
            <strong>{name}</strong>
            {appPost && <span className="slack-app-tag">APP</span>}
            <span className="muted small">{clock(m.ts)}</span>
          </div>
        )}
        {m.deleted ? (
          <p className="slack-text muted">This message was deleted.</p>
        ) : (
          <>
            {(m.text || m.edited) && (
              <div className="slack-text">
                {render(parseSlack(m.text), users)}
                {m.edited && <span className="muted small"> (edited)</span>}
              </div>
            )}
            {m.attachments?.map((a, i) => (
              <Attachment key={i} a={a} users={users} />
            ))}
          </>
        )}
        {m.files.length > 0 && (
          <div className="slack-files">
            {m.files.map((f, i) => (
              <FileView key={f.id ?? i} f={f} fetch={file && f.id ? (thumb) => file(m.ts, f.id!, thumb) : undefined} />
            ))}
          </div>
        )}
        {!file && m.files.some((f) => f.id) && (
          <a className="small slack-file-permission" href="#/connectors">
            Manage Slack file access
          </a>
        )}
        {m.reactions.length > 0 && (
          <div className="slack-reactions">
            {m.reactions.map((r) => {
              const mine = r.users.includes(me);
              return (
                <button
                  type="button"
                  key={r.name}
                  className={`slack-reaction ${mine ? "mine" : ""}`}
                  aria-pressed={mine}
                  aria-label={`${r.name}, ${r.users.length}`}
                  title={r.users.map((u) => users[u] || u).join(", ")}
                  onClick={() => void toggle(r.name, !mine)}
                >
                  {emojiChar(r.name) ?? `:${r.name}:`} <span>{r.users.length}</span>
                </button>
              );
            })}
          </div>
        )}
        {onThread && m.replyCount > 0 && (
          <button type="button" className="slack-replies" onClick={() => onThread(m.ts)}>
            <strong>{m.replyCount === 1 ? "1 reply" : `${m.replyCount} replies`}</strong>
            <span className="muted small">View thread</span>
          </button>
        )}
        {error && (
          <p className="small automation-reason" role="alert">
            {error}
          </p>
        )}
      </div>
      {!m.deleted && (
        <div className="slack-actions" role="group" aria-label="Message actions">
          {(more ? [...QUICK, ...MORE] : QUICK).map((r) => (
            <button
              type="button"
              key={r}
              className="btn-icon slack-action"
              aria-label={`React ${r}`}
              title={`:${r}:`}
              onClick={() => void toggle(r, !m.reactions.some((x) => x.name === r && x.users.includes(me)))}
            >
              {emojiChar(r)}
            </button>
          ))}
          {!more && (
            <button type="button" className="btn-icon slack-action" aria-label="More reactions" onClick={() => setMore(true)}>
              +
            </button>
          )}
          {onThread && (
            <button type="button" className="btn-text btn-small" onClick={() => onThread(m.ts)}>
              Reply in thread
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function clock(ts: string): string {
  return new Date(Number(ts) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
