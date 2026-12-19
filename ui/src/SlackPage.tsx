import { setSlackChannelMuted, slackChannelMuted, useMutedSlackChannels } from "./slackMute";
// The owner's own Slack in Crew: a conversation's page (messages
// drawn as Slack draws them: pictures, grouped by author and day, attachments
// as cards, Load older, threads in a pane he can resize, reactions, and a
// reply box with formatting that posts as him). yardd's slack/inbox.rs keeps
// them; Slack's text is untrusted and drawn as React elements only
// (slackText.ts).
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { SlackAttachment, SlackConversation, SlackFile, SlackMessage, SessionMeta, SlackPage as Page, SlackPerson } from "./protocol";
import { dragHasFiles, humanSize, pastedFiles, tooLarge } from "./attach";
import { slackMe, type Actions, type Route, type State } from "./store";
import { Icon, MenuButton, RowMark, Resizer, useWidth } from "./App";
import { ROW_LABEL, type RowState } from "./rowState";
import { AttachmentPreview } from "./FileView";
import { AnchoredPopover } from "./AnchoredPopover";
import { SLACK_MARK } from "./SlackSetup";
import { parseSlack, emojiChar } from "./slackText";
import { render } from "./SlackMarkup";
import {
  applyFormat, applyLink, callableAgents, calledAgents, composerKey, initials, linkUrl, mentionablePeople, mentionedPeople, mentionQuery, pageKey, startsGroup, suggestMentions, topLevel, type CallableAgent, type SlackFormat,
} from "./slackInbox";

const CLOSE = "M6 6l12 12M18 6L6 18";
const ARROW_UP = "M12 19V5M5 12l7-7 7 7";
const CHECK = "m5 12 5 5 9-11";
const PAPERCLIP = "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48";
const DOWNLOAD = "M12 4v11M7 10l5 5 5-5M5 20h14";
const PLAY = "M8 5v14l11-7Z";
/** Files in one message, as Slack's own limit. */
const MAX_FILES = 10;
/** A file's bytes by where it is: asked of yardd, which fetches it as him. */
type FetchFile = (ts: string, id: string, thumb: boolean) => Promise<{ url?: string; mime?: string; error?: string }>;
const BELL = "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4";
const BELL_OFF = "M10 21h4M9 3a6 6 0 0 1 9 5c0 1 .1 2 .3 3M6 8c0 7-3 7-3 9h14M3 3l18 18";
const STAR = "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8Z";
/** Reactions offered on a message: these first, the rest under More. */
const QUICK = ["thumbsup", "white_check_mark", "eyes"];
const MORE = ["joy", "pray", "tada", "heart", "fire", "raised_hands"];
const THREAD_W = 400;
export const THREAD_ICON = "M4 5h16v11H9l-5 4V5Z";

/** A picture's address the page may load: what yardd lets through, checked again. */
const pictured = (src: string | undefined) => (src && /^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(src) ? src : undefined);

/** A person's (or an app's) picture; their initials when there is none, or it does not load. */
export function SlackFace({ name, src, className = "" }: { name: string; src?: string; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const url = pictured(src);
  if (url && broken !== url) return <img className={`slack-face slack-face-img ${className}`} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(url)} />;
  return <span className={`slack-face ${className}`} aria-hidden="true">{initials(name)}</span>;
}

function ConversationFace({ c }: { c: SlackConversation }) {
  if (c.kind === "im") return <SlackFace name={c.name} src={c.face} />;
  return <span className={`slack-face slack-face-${c.kind}`} aria-hidden="true">{c.kind === "mpim" ? c.name.split(",").length + 1 : "#"}</span>;
}

/** How far a load is: a bar, moving on its own while the total is not known. */
export function SyncBar({ done, total }: { done: number; total: number }) {
  return (
    <span className={`slack-sync-bar ${total ? "" : "unknown"}`} role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={total || undefined} aria-valuenow={total ? done : undefined}>
      <span style={{ width: total ? `${Math.round((done / total) * 100)}%` : undefined }} />
    </span>
  );
}

export function SlackConversationPage({ state, actions, team, channel, thread, focus, work, markFor, renderWork }: {
  state: State; actions: Actions; team: string; channel: string; thread?: string; focus?: string; work?: string;
  markFor(session: SessionMeta): RowState; renderWork(session: SessionMeta): ReactNode;
}) {
  const conversation = state.slackInbox.find((c) => c.team === team && c.id === channel);
  const legacyMutes = useMutedSlackChannels();
  const muted = !!conversation && slackChannelMuted(conversation, legacyMutes);
  const page = state.slackPages[pageKey(team, channel)];
  const slackRoute = { page: "slack" as const, team, channel, thread, focus };
  const places = (state.slack?.places ?? []).filter((p) => p.key === `${team}/${channel}/${thread ?? ""}`);
  const picked = places.find((p) => p.sessionId === work);
  const selected = picked && state.sessions[picked.sessionId];
  const agentWork = places.map((p) => {
    const agent = state.agents.find((a) => a.id === p.agentId);
    const session = state.sessions[p.sessionId];
    if (!agent || !session) return null;
    const mark = markFor(session);
    return (
      <button key={p.sessionId} className="btn" onClick={() => actions.go({ ...slackRoute, work: p.sessionId })}>
        <RowMark state={mark} />{agent.name} · {ROW_LABEL[mark]}
      </button>
    );
  }).filter(Boolean);
  const workBar = agentWork.length ? <div className="slack-work-bar"><span className="muted small">Mate work</span>{agentWork}</div> : null;
  const [threadW, setThreadW] = useWidth("yard.slack.thread.w", THREAD_W);
  const mine = slackMe(state);
  const me = mine?.userId ?? "";
  const connected = mine?.step === "ready";
  // Through a host's Slack, only that host's agents can be called: it makes the mention.
  const from = state.slackFrom;
  const callable = callableAgents(from ? state.agents.filter((a) => a.id.startsWith(`${from}~`)) : state.agents, state.slack?.agentApps, team);
  // The workspace's people, for @: asked once per connection.
  const [people, setPeople] = useState<SlackPerson[]>([]);
  useEffect(() => {
    let live = true;
    if (connected) void actions.slackPeople().then((list) => live && setPeople(list));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, state.connected, team]);
  const mentionable = mentionablePeople(people);
  // Files show and can be shared once his app may (an app approved before
  // files were asked for says so on the Connectors page).
  const canFiles = connected && !!mine?.files;
  const fetchFile: FetchFile = (ts, id, thumb) => actions.slackFile(team, channel, ts, id, thumb);
  useEffect(() => {
    actions.slackLoad(team, channel);
    // Reload when file access changes so stored placeholders can be resolved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team, channel, state.connected, canFiles]);
  // Read up to the newest message shown, here and in Slack.
  const newest = page?.messages.filter(topLevel).at(-1)?.ts;
  useEffect(() => {
    if (!thread && !work && newest && conversation && newest > conversation.lastRead) actions.slackRead(team, channel, newest);
  }, [thread, work, newest, conversation?.lastRead]);
  if (!conversation) {
    const importing = !!state.slackSync?.running;
    return (
      <div className="hosts slack-page">
        <header className="bar">
          <MenuButton />
          <h1>Slack</h1>
        </header>
        <div className="scroll">
          <p className="muted slack-empty">
            {importing ? "Your Slack is still importing. This conversation shows once it is loaded." : state.slackInbox.length ? "This conversation is not in your Slack inbox." : "Connect your Slack under Connectors to see your direct messages here."}
          </p>
        </div>
      </div>
    );
  }
  const kind = { im: "Direct message", mpim: "Group direct message", channel: "Channel", group: "Private channel" }[conversation.kind];
  const favorite = !!conversation.favorite;
  return (
    <div className={`hosts slack-page ${thread ? "slack-has-thread" : ""} ${selected ? "slack-with-agent-work" : ""}`} style={{ "--slack-thread-w": `${threadW}px` } as CSSProperties}>
      {selected && (
        <div className="slack-agent-work">
          <div className="slack-work-bar">
            <button className="btn" onClick={() => actions.go(slackRoute)}>Back to {thread ? "Slack thread" : conversation.name}</button>
            <span className="muted small">Private mate work</span>
          </div>
          {renderWork(selected)}
        </div>
      )}
      {(!selected || !thread) && <div className="slack-main">
        <header className="bar slack-conversation-head">
          <MenuButton />
          {(conversation.kind === "im" || conversation.kind === "mpim") && <ConversationFace c={conversation} />}
          <div className="slack-title">
            <div className="slack-title-line">
              <h1>{conversation.name}</h1>
              <button
                className={`btn-icon slack-favorite ${favorite ? "on" : ""}`}
                aria-pressed={favorite}
                aria-label={favorite ? `Remove ${conversation.name} from favorites` : `Add ${conversation.name} to favorites`}
                title={favorite ? "Remove from favorites" : "Add to favorites"}
                onClick={() => actions.slackFavorite(team, channel, !favorite)}
              >
                <Icon d={STAR} size={14} />
              </button>
              {(conversation.kind === "channel" || conversation.kind === "group") && (
                <button
                  className="btn-icon slack-mute"
                  aria-pressed={muted}
                  aria-label={`Mute ${conversation.name} in Crew`}
                  title={muted ? "Unmute in Crew" : conversation.muted === undefined ? "Hide until mentioned on this device" : "Hide until mentioned in Crew"}
                  onClick={() => conversation.muted === undefined ? setSlackChannelMuted(team, channel, !muted) : actions.slackMute(team, channel, !muted)}
                >
                  <Icon d={muted ? BELL_OFF : BELL} size={14} />
                </button>
              )}
            </div>
            <span className="muted small slack-kind">{kind}</span>
          </div>
        </header>
        <MessageList
          page={page}
          me={me}
          onOlder={page?.more && page.messages.length ? () => actions.slackLoad(team, channel, { before: page.messages[0].ts }) : undefined}
          onThread={(ts) => actions.go({ page: "slack", team, channel, thread: ts })}
          react={(ts, name, add) => actions.slackReact(team, channel, ts, name, add)}
          filter={topLevel}
          file={canFiles ? fetchFile : undefined}
        />
        {!thread && !selected && workBar}
        <SlackComposer key={`${team}/${channel}`} placeholder={`Message ${conversation.name}`} disabled={!connected} agents={callable} people={mentionable} send={(text, mentions, who) => actions.slackSend(team, channel, text, undefined, mentions, who)} upload={canFiles ? (files, text, mentions, who) => actions.slackUpload(team, channel, files, text, undefined, mentions, who) : undefined} />
      </div>}
      {thread && (
        <aside className="slack-thread" aria-label="Thread">
          <Resizer width={threadW} min={300} max={720} initial={THREAD_W} dir={-1} cssVar="--slack-thread-w" label="Resize the thread" onWidth={setThreadW} />
          <ThreadPane key={thread} state={state} actions={actions} team={team} channel={channel} ts={thread} focus={focus} workBar={selected ? null : workBar} me={me} connected={connected} canFiles={canFiles} agents={callable} people={mentionable} name={conversation.name} onClose={() => actions.go({ page: "slack", team, channel })} />
        </aside>
      )}
    </div>
  );
}

function ThreadPane({ state, actions, team, channel, ts, focus, workBar, me, connected, canFiles, agents, people, name, onClose }: { state: State; actions: Actions; team: string; channel: string; ts: string; focus?: string; workBar?: ReactNode; me: string; connected: boolean; canFiles: boolean; agents: CallableAgent[]; people: CallableAgent[]; name: string; onClose(): void }) {
  const page = state.slackPages[pageKey(team, channel, ts)];
  useEffect(() => {
    actions.slackLoad(team, channel, { thread: ts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team, channel, ts, canFiles]);
  return (
    <>
      <header className="bar slack-thread-head">
        <div className="slack-thread-title">
          <h2>Thread</h2>
          <span className="muted small slack-kind">{name}</span>
        </div>
        <span className="spacer" />
        <button className="btn-icon" aria-label="Close thread" onClick={onClose}>
          <Icon d={CLOSE} size={14} />
        </button>
      </header>
      <MessageList page={page} me={me} focus={focus} react={(m, name, add) => actions.slackReact(team, channel, m, name, add)} thread file={canFiles ? (m, id, thumb) => actions.slackFile(team, channel, m, id, thumb) : undefined} />
      {workBar}
      <SlackComposer key={ts} placeholder="Reply in the thread" disabled={!connected} agents={agents} people={people} send={(text, mentions, who) => actions.slackSend(team, channel, text, ts, mentions, who)} upload={canFiles ? (files, text, mentions, who) => actions.slackUpload(team, channel, files, text, ts, mentions, who) : undefined} />
    </>
  );
}

function MessageList({ page, me, onOlder, onThread, react, filter, thread, file, focus }: {
  page: Page | undefined;
  me: string;
  onOlder?: () => void;
  onThread?: (ts: string) => void;
  react(ts: string, name: string, add: boolean): Promise<{ error?: string }>;
  filter?: (m: SlackMessage) => boolean;
  /** A thread: its first message stands apart from the replies. */
  thread?: boolean;
  /** Fetches a file's bytes; none while his app may not read files. */
  file?: FetchFile;
  focus?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const messages = (page?.messages ?? []).filter(filter ?? (() => true));
  const last = messages.at(-1)?.ts;
  const first = messages[0]?.ts;
  const atBottom = useRef(true);
  // New messages keep the view at the bottom when it was there; an older page
  // added on top keeps the reader where they were.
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
  // On a touch screen a tap picks the message whose actions show.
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
        <button className="btn-text slack-older" disabled={page?.loading} onClick={onOlder}>
          {page?.loading ? "Loading…" : "Load older messages"}
        </button>
      )}
      {!page && <p className="muted small slack-empty">Loading…</p>}
      {page && !messages.length && !page.loading && <p className="muted small slack-empty">No messages in the last 60 days.</p>}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const day = !prev || new Date(Number(prev.ts) * 1000).toDateString() !== new Date(Number(m.ts) * 1000).toDateString();
        // In a thread the first message is the one answered: the replies start a group of their own.
        const head = startsGroup(prev, m) || (!!thread && i === 1);
        return (
          <Fragment key={m.ts}>
            {day && <div className="slack-day" role="separator"><span>{dayLabel(m.ts)}</span></div>}
            {thread && i === 1 && <div className="slack-day slack-reply-count" role="separator"><span>{messages.length === 2 ? "1 reply" : `${messages.length - 1} replies`}</span></div>}
            <MessageRow m={m} focused={m.ts === focus} head={head} root={!!thread && i === 0} name={name(m)} face={faces[m.user]} users={users} me={me} onThread={onThread} react={react} file={file} picked={picked === m.ts} onPick={() => setPicked(picked === m.ts ? null : m.ts)} />
          </Fragment>
        );
      })}
    </div>
  );
}

function MessageRow({ m, focused, head, root, name, face, users, me, onThread, react, file, picked, onPick }: {
  m: SlackMessage;
  focused: boolean;
  head: boolean;
  /** The message a thread answers, above its reply separator. */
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
      <span className="slack-gutter">{head ? <SlackFace name={name} src={appPost ? m.icon || face : face} /> : <span className="slack-time-hover">{clock(m.ts)}</span>}</span>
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
            {m.attachments?.map((a, i) => <Attachment key={i} a={a} users={users} />)}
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
          <a className="small slack-file-permission" href="#/connectors">Manage Slack file access</a>
        )}
        {m.reactions.length > 0 && (
          <div className="slack-reactions">
            {m.reactions.map((r) => {
              const mine = r.users.includes(me);
              return (
                <button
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
          <button className="slack-replies" onClick={() => onThread(m.ts)}>
            <strong>{m.replyCount === 1 ? "1 reply" : `${m.replyCount} replies`}</strong>
            <span className="muted small">View thread</span>
          </button>
        )}
        {error && <p className="small automation-reason" role="alert">{error}</p>}
      </div>
      {!m.deleted && (
        <div className="slack-actions" role="group" aria-label="Message actions">
          {(more ? [...QUICK, ...MORE] : QUICK).map((r) => (
            <button key={r} className="btn-icon slack-action" aria-label={`React ${r}`} title={`:${r}:`} onClick={() => void toggle(r, !m.reactions.some((x) => x.name === r && x.users.includes(me)))}>
              {emojiChar(r)}
            </button>
          ))}
          {!more && (
            <button className="btn-icon slack-action" aria-label="More reactions" onClick={() => setMore(true)}>
              +
            </button>
          )}
          {onThread && (
            <button className="btn-text btn-small" onClick={() => onThread(m.ts)}>
              Reply in thread
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** What a file is, in a word. */
const fileWhat = (f: SlackFile) => (f.kind?.startsWith("image/") ? "Image" : f.kind?.startsWith("video/") ? "Video" : f.kind?.startsWith("audio/") ? "Audio" : "File");

/** A file in a message. A picture shows itself (Slack's smaller copy, the
 *  whole one on a click); a video or a sound plays once asked for (its bytes
 *  come whole); anything else saves. Every one keeps its link to Slack. With
 *  no `fetch` (his app may not read files, or the message was kept before
 *  files could be fetched) it is that link only. */
function FileView({ f, fetch }: { f: SlackFile; fetch?: (thumb: boolean) => Promise<{ url?: string; mime?: string; error?: string }> }) {
  const what = fileWhat(f);
  const image = what === "Image";
  const [thumb, setThumb] = useState<string | null>(null);
  const [full, setFull] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!image || !fetch) return;
    let live = true;
    void fetch(!!f.thumb).then((r) => {
      if (!live) return;
      if (r.url && r.mime?.startsWith("image/")) setThumb(r.url);
      else setError(r.error ?? "Slack sent no picture.");
    });
    return () => {
      live = false;
    };
    // The file is the same for the life of its message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.id, f.kind, f.thumb, !!fetch]);
  const whole = async (): Promise<{ url?: string; mime?: string }> => {
    if (!fetch) return {};
    setBusy(true);
    setError(null);
    const r = await fetch(false);
    setBusy(false);
    if (r.error || !r.url) setError(r.error ?? "Slack did not send the file.");
    return r;
  };
  const save = async () => {
    const r = await whole();
    if (!r.url) return;
    const a = document.createElement("a");
    a.href = r.url;
    a.download = f.name;
    document.body.append(a);
    a.click();
    a.remove();
  };
  const play = async () => {
    const r = await whole();
    // Drawn only as what it says it is: a video in a player, a picture as a picture.
    if (r.url && (r.mime?.startsWith("video/") || r.mime?.startsWith("audio/") || r.mime?.startsWith("image/"))) setFull(r.url);
  };
  const size = f.size ? humanSize(f.size) : "";
  const inSlack = f.url && /^https:\/\//.test(f.url) ? f.url : null;
  const caption = (
    <span className="slack-file-caption small">
      <span className="slack-file-kind">{what}</span>
      {fetch && what === "File" ? (
        <button className="btn-text slack-file-name" aria-label={`Open ${f.name}`} onClick={() => setOpen(true)}>{f.name}</button>
      ) : <span className="slack-file-name">{f.name}</span>}
      {size && <span className="muted">{size}</span>}
      {fetch && (
        <button className="btn-icon" aria-label={`Save ${f.name}`} title="Save" disabled={busy} onClick={() => void save()}>
          <Icon d={DOWNLOAD} size={14} />
        </button>
      )}
      {inSlack && (
        <a className="muted" href={inSlack} target="_blank" rel="noopener noreferrer">
          Open in Slack
        </a>
      )}
    </span>
  );
  if (!fetch) return <span className="slack-file slack-file-plain">{caption}</span>;
  const ratio = f.w && f.h ? `${f.w} / ${f.h}` : undefined;
  return (
    <div className={`slack-file slack-file-${what.toLowerCase()}`}>
      {image && (
        <button
          className="slack-file-picture"
          aria-label={`Open ${f.name}`}
          style={ratio ? ({ aspectRatio: ratio } as CSSProperties) : undefined}
          disabled={!thumb}
          onClick={() => setOpen(true)}
        >
          {thumb ? <img src={thumb} alt={f.name} /> : <span className="muted small">{error ? "Not shown" : "Loading…"}</span>}
        </button>
      )}
      {(what === "Video" || what === "Audio") &&
        (full ? (
          what === "Video" ? <video className="slack-file-video" src={full} controls autoPlay aria-label={f.name} /> : <audio src={full} controls autoPlay aria-label={f.name} />
        ) : (
          <button className="slack-file-play" aria-label={`Play ${f.name}`} disabled={busy} onClick={() => void play()}>
            {busy ? <span className="send-wait" aria-label="Loading" /> : <Icon d={PLAY} size={18} />}
            <span>{busy ? "Loading…" : "Play"}</span>
          </button>
        ))}
      {caption}
      {error && <p className="small automation-reason" role="alert">{error}</p>}
      {open && (
        <AttachmentPreview name={f.name} load={async () => {
          const reply = await fetch(false);
          if (!reply.url) throw new Error(reply.error ?? "Slack did not send the file.");
          return reply.url;
        }} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

/** An attachment as Slack draws one: a coloured bar, then its author, title
 *  (a link when it has one), text, fields and footer. */
function Attachment({ a, users }: { a: SlackAttachment; users: Record<string, string> }) {
  const color = a.color === "good" ? "var(--ok)" : a.color === "warning" ? "var(--warn)" : a.color === "danger" ? "var(--bad-ink)" : a.color && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : undefined;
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

const FORMATS: { format: SlackFormat; label: string; d: string; keys?: string }[] = [
  { format: "bold", label: "Bold", d: "M7 5h6a3.5 3.5 0 0 1 0 7H7ZM7 12h7a3.5 3.5 0 0 1 0 7H7Z", keys: "b" },
  { format: "italic", label: "Italic", d: "M10 5h8M6 19h8M14 5l-4 14", keys: "i" },
  { format: "strike", label: "Strikethrough", d: "M4 12h16M16 7.5C15.5 6 14 5 12 5c-2.5 0-4 1.3-4 3 0 1 .5 1.8 1.5 2.5M8 16.500c.5 1.500 2 2.500 4 2.500 2.500 0 4-1.300 4-3 0-.700-.200-1.300-.700-1.800" },
  { format: "code", label: "Code", d: "M8 8l-4 4 4 4M16 8l4 4-4 4" },
  { format: "block", label: "Code block", d: "M4 5h16v14H4ZM9 10l-2 2 2 2M15 10l2 2-2 2" },
  { format: "quote", label: "Quote", d: "M5 5v14M10 8h9M10 12h9M10 16h6" },
  { format: "bullets", label: "Bulleted list", d: "M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" },
  { format: "numbers", label: "Numbered list", d: "M10 7h10M10 12h10M10 17h10M4 5.500l1.500-.500v4M4 14.500c0-1 2.500-1 2.500.200 0 .800-2.500 1.800-2.500 3.300h2.500" },
];
const LINK = "M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1";

function SlackComposer({ placeholder, disabled, agents, people, send, upload }: {
  placeholder: string;
  disabled: boolean;
  agents: CallableAgent[];
  people: CallableAgent[];
  send(text: string, mentions: string[], people: string[]): Promise<{ error?: string }>;
  /** Shares files with the text as their comment; none while his app may not. */
  upload?(files: File[], text: string, mentions: string[], people: string[]): Promise<{ error?: string }>;
}) {
  // Files waiting to go with the message.
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const add = (list: File[]) => {
    if (!list.length) return;
    if (!upload) return setError("Allow files for your Slack on the Connectors page first.");
    const big = list.map((f) => tooLarge(f.size)).find(Boolean);
    if (big) return setError(big);
    setError(null);
    setFiles((was) => {
      const next = [...was, ...list];
      if (next.length > MAX_FILES) setError(`${MAX_FILES} files at most in one message.`);
      return next.slice(0, MAX_FILES);
    });
  };
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // The selection to restore once a picked handle or a format is in the box:
  // placed right after the redraw, before the next key can land.
  const selectAfter = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const at = selectAfter.current;
    if (at === null || !box.current) return;
    selectAfter.current = null;
    box.current.focus();
    box.current.setSelectionRange(at[0], at[1]);
  }, [text]);
  // The box grows with what is written, up to its CSS limit.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  // The @ list: its highlighted row, and the text it was closed on by Escape
  // (it stays closed until he types).
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  // People he picked from the list: of two with one name, the picked one is meant.
  const [picked, setPicked] = useState<string[]>([]);
  const listId = useId();
  const query = agents.length || people.length ? mentionQuery(text, caret) : null;
  const suggestions = query === null || dismissed === text ? [] : suggestMentions(agents, people, query);
  const highlighted = Math.min(active, suggestions.length - 1);
  useEffect(() => setActive(0), [query, suggestions.length]);
  // A long list scrolls to keep the highlighted row in sight.
  useEffect(() => {
    if (suggestions.length) document.getElementById(`${listId}-${highlighted}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, highlighted, suggestions.length]);
  const called = calledAgents(text, agents);
  const mentioned = mentionedPeople(text, people, picked);
  const edit = (next: { text: string; start: number; end: number }) => {
    setText(next.text);
    setCaret(next.end);
    selectAfter.current = [next.start, next.end];
  };
  const pick = (a: CallableAgent) => {
    const start = text.slice(0, caret).lastIndexOf("@");
    const next = `${text.slice(0, start)}@${a.handle} ${text.slice(caret)}`;
    const at = start + a.handle.length + 2;
    if (a.person) setPicked((was) => [...was.filter((id) => id !== a.id), a.id]);
    edit({ text: next, start: at, end: at });
  };
  const selection = (): [number, number] => [box.current?.selectionStart ?? text.length, box.current?.selectionEnd ?? text.length];
  const format = (f: SlackFormat) => {
    const [start, end] = selection();
    edit(applyFormat(text, start, end, f));
  };
  // The link form: its address, and the selection it will replace.
  const [link, setLink] = useState<{ url: string; label: string; start: number; end: number } | null>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  const openLink = () => {
    const [start, end] = selection();
    setLink({ url: "", label: text.slice(start, end), start, end });
  };
  const url = link ? linkUrl(link.url) : null;
  const addLink = () => {
    if (!link || !url) return;
    edit(applyLink(text, link.start, link.end, url, link.label));
    setLink(null);
  };
  const go = async () => {
    const t = text.trim();
    if ((!t && !files.length) || sending) return;
    setSending(true);
    setError(null);
    const who = mentionedPeople(t, people, picked).map((p) => p.id);
    const r = files.length && upload ? await upload(files, t, calledAgents(t, agents), who) : await send(t, calledAgents(t, agents), who);
    setSending(false);
    if (r.error) setError(r.error);
    else {
      setText("");
      setPicked([]);
      setFiles([]);
    }
  };
  const hint = [
    called.length ? `Calls ${agents.filter((a) => called.includes(a.id)).map((a) => a.name).join(", ")}: it answers here if its app is in this conversation` : "",
    mentioned.length ? `Mentions ${mentioned.map((p) => p.name).join(", ")}` : "",
  ].filter(Boolean).join(" · ");
  return (
    <div className="slack-compose">
      {suggestions.length > 0 && (
        <div className="mention-list slack-mention-list" id={listId} role="listbox" aria-label="People and agents">
          {suggestions.map((a, i) => (
            <button
              key={`${a.person ? "p" : "a"}-${a.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === highlighted}
              tabIndex={-1}
              className={`picker-item menu-item ${i === highlighted ? "active" : ""}`}
              // Keep the caret in the box while the pick is made.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(a)}
            >
              {a.person && <SlackFace name={a.name} src={a.face} />}
              <strong>{a.name}</strong>
              {!a.person && <span className="muted small">@{a.handle}</span>}
            </button>
          ))}
        </div>
      )}
      <div
        className={`composer slack-composer ${over ? "drop-over" : ""}`}
        onDragOver={(e) => {
          if (!dragHasFiles(e.dataTransfer) || disabled) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
        onDrop={(e) => {
          if (!dragHasFiles(e.dataTransfer) || disabled) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          add([...e.dataTransfer.files]);
        }}
      >
        {link && (
          <AnchoredPopover anchor={linkButton} label="Add a link" onClose={() => setLink(null)}>
            <form
              className="slack-link-form"
              onSubmit={(e) => {
                e.preventDefault();
                addLink();
              }}
            >
              <label>
                <span className="muted small">Text</span>
                <input className="field" value={link.label} placeholder="What it says" onChange={(e) => setLink({ ...link, label: e.target.value })} />
              </label>
              <label>
                <span className="muted small">Link</span>
                <input className="field" autoFocus value={link.url} placeholder="https://" inputMode="url" onChange={(e) => setLink({ ...link, url: e.target.value })} />
              </label>
              <div className="composer-row">
                <span className="spacer" />
                <button type="button" className="btn" onClick={() => setLink(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={!url}>
                  Add link
                </button>
              </div>
            </form>
          </AnchoredPopover>
        )}
        <textarea
          ref={box}
          rows={1}
          aria-label={placeholder}
          placeholder={disabled ? "Your Slack is not connected" : placeholder}
          value={text}
          disabled={disabled}
          aria-autocomplete={agents.length || people.length ? "list" : undefined}
          aria-expanded={agents.length || people.length ? suggestions.length > 0 : undefined}
          aria-controls={suggestions.length ? listId : undefined}
          aria-activedescendant={suggestions.length ? `${listId}-${highlighted}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setDismissed(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onPaste={(e) => {
            // A copied picture or file is attached; copied text is pasted as text.
            const pasted = pastedFiles(e.clipboardData);
            if (!pasted.length) return;
            e.preventDefault();
            add(pasted);
          }}
          onKeyDown={(e) => {
            // Slack's own keys for the marks.
            const mark = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey ? FORMATS.find((f) => f.keys === e.key.toLowerCase()) : undefined;
            if (mark) {
              e.preventDefault();
              format(mark.format);
              return;
            }
            const k = composerKey({ key: e.key, shiftKey: e.shiftKey, composing: e.nativeEvent.isComposing }, suggestions, highlighted, query);
            if (!k) return;
            e.preventDefault();
            if (k.do === "move") setActive(k.to);
            else if (k.do === "pick") pick(k.agent);
            else if (k.do === "send") void go();
            else {
              // Only the list closes, not the thread pane or the drawer behind it.
              e.stopPropagation();
              setDismissed(text);
            }
          }}
        />
        {files.length > 0 && (
          <ul className="slack-pending" aria-label="Files to send">
            {files.map((f, i) => (
              <li key={i} className="slack-file slack-file-plain small">
                <span className="slack-file-kind">{f.type.startsWith("image/") ? "Image" : f.type.startsWith("video/") ? "Video" : "File"}</span>
                <span className="slack-file-name">{f.name}</span>
                <span className="muted">{humanSize(f.size)}</span>
                <button type="button" className="btn-icon" aria-label={`Remove ${f.name}`} disabled={sending} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                  <Icon d={CLOSE} size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="composer-row slack-composer-bottom">
          <div className="slack-format" role="toolbar" aria-label="Formatting">
            {FORMATS.map((f) => (
              <button key={f.format} type="button" className="btn-icon" aria-label={f.label} title={f.label} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => format(f.format)}>
                <Icon d={f.d} size={15} />
              </button>
            ))}
            <button ref={linkButton} type="button" className="btn-icon" aria-label="Link" title="Link" aria-haspopup="dialog" aria-expanded={!!link} disabled={disabled} onClick={openLink}>
              <Icon d={LINK} size={15} />
            </button>
            <span className="slack-format-gap" aria-hidden="true" />
            <button type="button" className="btn-icon" aria-label="Attach files" title="Attach files, images or videos" disabled={disabled} onClick={() => (upload ? picker.current?.click() : setError("Allow files for your Slack on the Connectors page first."))}>
              <Icon d={PAPERCLIP} size={15} />
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Files to attach"
              onChange={(e) => {
                add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
          </div>
          <button className="send" aria-label="Send" disabled={disabled || sending || (!text.trim() && !files.length)} onClick={() => void go()}>
            {sending ? <span className="send-wait" aria-label="Sending" /> : <Icon d={ARROW_UP} width={2.5} />}
          </button>
          <span className="muted small slack-compose-hint">{sending && files.length ? "Sending to Slack…" : hint || "Sends as you, in Slack · @ to mention someone"}</span>
        </div>
      </div>
      {error && <p className="small automation-reason" role="alert">{error}</p>}
    </div>
  );
}

function clock(ts: string): string {
  return new Date(Number(ts) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function dayLabel(ts: string): string {
  const d = new Date(Number(ts) * 1000);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
