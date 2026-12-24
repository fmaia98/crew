import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { ROW_LABEL, RowMark, type RowState } from "@/entities/session";
import { callableAgents, mentionablePeople, pageKey, setSlackChannelMuted, slackChannelMuted, topLevel, useMutedSlackChannels } from "@/entities/slack";
import { type Actions, type State, slackMe } from "@/entities/yard";
import type { SessionMeta, SlackPerson } from "@/shared/api";
import { useWidth } from "@/shared/lib";
import { Icon, MenuButton, Resizer } from "@/shared/ui";
import { MessageList } from "./MessageList";
import { SlackComposer } from "./SlackComposer";
import { ConversationFace } from "./SlackFace";
import type { FetchFile } from "./SlackFile";
import { ThreadPane } from "./ThreadPane";

const BELL = "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4";
const BELL_OFF = "M10 21h4M9 3a6 6 0 0 1 9 5c0 1 .1 2 .3 3M6 8c0 7-3 7-3 9h14M3 3l18 18";
const STAR = "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8Z";

const THREAD_W = 400;

export function SlackConversationPage({
  state,
  actions,
  team,
  channel,
  thread,
  focus,
  work,
  markFor,
  renderWork,
}: {
  state: State;
  actions: Actions;
  team: string;
  channel: string;
  thread?: string;
  focus?: string;
  work?: string;
  markFor(session: SessionMeta): RowState;
  renderWork(session: SessionMeta): ReactNode;
}) {
  const conversation = state.slackInbox.find((c) => c.team === team && c.id === channel);
  const legacyMutes = useMutedSlackChannels();
  const muted = !!conversation && slackChannelMuted(conversation, legacyMutes);
  const page = state.slackPages[pageKey(team, channel)];
  const slackRoute = { page: "slack" as const, team, channel, thread, focus };
  const places = (state.slack?.places ?? []).filter((p) => p.key === `${team}/${channel}/${thread ?? ""}`);
  const picked = places.find((p) => p.sessionId === work);
  const selected = picked && state.sessions[picked.sessionId];
  const agentWork = places
    .map((p) => {
      const agent = state.agents.find((a) => a.id === p.agentId);
      const session = state.sessions[p.sessionId];
      if (!agent || !session) return null;
      const mark = markFor(session);
      return (
        <button type="button" key={p.sessionId} className="btn" onClick={() => actions.go({ ...slackRoute, work: p.sessionId })}>
          <RowMark state={mark} />
          {agent.name} · {ROW_LABEL[mark]}
        </button>
      );
    })
    .filter(Boolean);
  const workBar = agentWork.length ? (
    <div className="slack-work-bar">
      <span className="muted small">Mate work</span>
      {agentWork}
    </div>
  ) : null;
  const [threadW, setThreadW] = useWidth("yard.slack.thread.w", THREAD_W);
  const mine = slackMe(state);
  const me = mine?.userId ?? "";
  const connected = mine?.step === "ready";
  const from = state.slackFrom;
  const callable = callableAgents(from ? state.agents.filter((a) => a.id.startsWith(`${from}~`)) : state.agents, state.slack?.agentApps, team);
  const [people, setPeople] = useState<SlackPerson[]>([]);
  useEffect(() => {
    let live = true;
    if (connected) void actions.slackPeople().then((list) => live && setPeople(list));
    return () => {
      live = false;
    };
  }, [connected, state.connected, team]);
  const mentionable = mentionablePeople(people);
  const canFiles = connected && !!mine?.files;
  const fetchFile: FetchFile = (ts, id, thumb) => actions.slackFile(team, channel, ts, id, thumb);
  useEffect(() => {
    actions.slackLoad(team, channel);
  }, [team, channel, state.connected, canFiles]);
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
            {importing
              ? "Your Slack is still importing. This conversation shows once it is loaded."
              : state.slackInbox.length
                ? "This conversation is not in your Slack inbox."
                : "Connect your Slack under Connectors to see your direct messages here."}
          </p>
        </div>
      </div>
    );
  }
  const kind = { im: "Direct message", mpim: "Group direct message", channel: "Channel", group: "Private channel" }[conversation.kind];
  const favorite = !!conversation.favorite;
  return (
    <div
      className={`hosts slack-page ${thread ? "slack-has-thread" : ""} ${selected ? "slack-with-agent-work" : ""}`}
      style={{ "--slack-thread-w": `${threadW}px` } as CSSProperties}
    >
      {selected && (
        <div className="slack-agent-work">
          <div className="slack-work-bar">
            <button type="button" className="btn" onClick={() => actions.go(slackRoute)}>
              Back to {thread ? "Slack thread" : conversation.name}
            </button>
            <span className="muted small">Private mate work</span>
          </div>
          {renderWork(selected)}
        </div>
      )}
      {(!selected || !thread) && (
        <div className="slack-main">
          <header className="bar slack-conversation-head">
            <MenuButton />
            {(conversation.kind === "im" || conversation.kind === "mpim") && <ConversationFace c={conversation} />}
            <div className="slack-title">
              <div className="slack-title-line">
                <h1>{conversation.name}</h1>
                <button
                  type="button"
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
                    type="button"
                    className="btn-icon slack-mute"
                    aria-pressed={muted}
                    aria-label={`Mute ${conversation.name} in Crew`}
                    title={muted ? "Unmute in Crew" : conversation.muted === undefined ? "Hide until mentioned on this device" : "Hide until mentioned in Crew"}
                    onClick={() => (conversation.muted === undefined ? setSlackChannelMuted(team, channel, !muted) : actions.slackMute(team, channel, !muted))}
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
          <SlackComposer
            key={`${team}/${channel}`}
            placeholder={`Message ${conversation.name}`}
            disabled={!connected}
            agents={callable}
            people={mentionable}
            send={(text, mentions, who) => actions.slackSend(team, channel, text, undefined, mentions, who)}
            upload={canFiles ? (files, text, mentions, who) => actions.slackUpload(team, channel, files, text, undefined, mentions, who) : undefined}
          />
        </div>
      )}
      {thread && (
        <aside className="slack-thread" aria-label="Thread">
          <Resizer width={threadW} min={300} max={720} initial={THREAD_W} dir={-1} cssVar="--slack-thread-w" label="Resize the thread" onWidth={setThreadW} />
          <ThreadPane
            key={thread}
            state={state}
            actions={actions}
            team={team}
            channel={channel}
            ts={thread}
            focus={focus}
            workBar={selected ? null : workBar}
            me={me}
            connected={connected}
            canFiles={canFiles}
            agents={callable}
            people={mentionable}
            name={conversation.name}
            onClose={() => actions.go({ page: "slack", team, channel })}
          />
        </aside>
      )}
    </div>
  );
}
