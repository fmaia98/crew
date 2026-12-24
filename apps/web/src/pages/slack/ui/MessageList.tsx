import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { startsGroup } from "@/entities/slack";
import type { SlackPage as Page, SlackMessage } from "@/shared/api";
import { MessageRow } from "./MessageRow";
import type { FetchFile } from "./SlackFile";

export function MessageList({
  page,
  me,
  onOlder,
  onThread,
  react,
  filter,
  thread,
  file,
  focus,
}: {
  page: Page | undefined;
  me: string;
  onOlder?: () => void;
  onThread?: (ts: string) => void;
  react(ts: string, name: string, add: boolean): Promise<{ error?: string }>;
  filter?: (m: SlackMessage) => boolean;
  thread?: boolean;
  file?: FetchFile;
  focus?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const messages = (page?.messages ?? []).filter(filter ?? (() => true));
  const last = messages.at(-1)?.ts;
  const first = messages[0]?.ts;
  const atBottom = useRef(true);
  const height = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (atBottom.current) el.scrollTop = el.scrollHeight;
  }, [last]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!atBottom.current && height.current) el.scrollTop += el.scrollHeight - height.current;
    height.current = el.scrollHeight;
  }, [first]);
  const revealed = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!focus || revealed.current === focus) return;
    const message = box.current?.querySelector<HTMLElement>(".slack-message-focused");
    if (!message) return;
    message.scrollIntoView({ block: "center" });
    revealed.current = focus;
  }, [focus, page]);
  const users = page?.users ?? {};
  const faces = page?.faces ?? {};
  const name = (m: SlackMessage) => users[m.user] || m.username || m.user || "Someone";
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div
      className="slack-messages"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        height.current = el.scrollHeight;
      }}
    >
      {onOlder && (
        <button type="button" className="btn-text slack-older" disabled={page?.loading} onClick={onOlder}>
          {page?.loading ? "Loading…" : "Load older messages"}
        </button>
      )}
      {!page && <p className="muted small slack-empty">Loading…</p>}
      {page && !messages.length && !page.loading && <p className="muted small slack-empty">No messages in the last 60 days.</p>}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const day = !prev || new Date(Number(prev.ts) * 1000).toDateString() !== new Date(Number(m.ts) * 1000).toDateString();
        const head = startsGroup(prev, m) || (!!thread && i === 1);
        return (
          <Fragment key={m.ts}>
            {day && (
              <div className="slack-day" role="separator">
                <span>{dayLabel(m.ts)}</span>
              </div>
            )}
            {thread && i === 1 && (
              <div className="slack-day slack-reply-count" role="separator">
                <span>{messages.length === 2 ? "1 reply" : `${messages.length - 1} replies`}</span>
              </div>
            )}
            <MessageRow
              m={m}
              focused={m.ts === focus}
              head={head}
              root={!!thread && i === 0}
              name={name(m)}
              face={faces[m.user]}
              users={users}
              me={me}
              onThread={onThread}
              react={react}
              file={file}
              picked={picked === m.ts}
              onPick={() => setPicked(picked === m.ts ? null : m.ts)}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

function dayLabel(ts: string): string {
  const d = new Date(Number(ts) * 1000);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
