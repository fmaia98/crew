import { type ReactNode, useEffect } from "react";
import { type CallableAgent, pageKey } from "@/entities/slack";
import type { Actions, State } from "@/entities/yard";
import { Icon } from "@/shared/ui";
import { CLOSE } from "./icons";
import { MessageList } from "./MessageList";
import { SlackComposer } from "./SlackComposer";

export function ThreadPane({
  state,
  actions,
  team,
  channel,
  ts,
  focus,
  workBar,
  me,
  connected,
  canFiles,
  agents,
  people,
  name,
  onClose,
}: {
  state: State;
  actions: Actions;
  team: string;
  channel: string;
  ts: string;
  focus?: string;
  workBar?: ReactNode;
  me: string;
  connected: boolean;
  canFiles: boolean;
  agents: CallableAgent[];
  people: CallableAgent[];
  name: string;
  onClose(): void;
}) {
  const page = state.slackPages[pageKey(team, channel, ts)];
  useEffect(() => {
    actions.slackLoad(team, channel, { thread: ts });
  }, [team, channel, ts, canFiles]);
  return (
    <>
      <header className="bar slack-thread-head">
        <div className="slack-thread-title">
          <h2>Thread</h2>
          <span className="muted small slack-kind">{name}</span>
        </div>
        <span className="spacer" />
        <button type="button" className="btn-icon" aria-label="Close thread" onClick={onClose}>
          <Icon d={CLOSE} size={14} />
        </button>
      </header>
      <MessageList
        page={page}
        me={me}
        focus={focus}
        react={(m, name, add) => actions.slackReact(team, channel, m, name, add)}
        thread
        file={canFiles ? (m, id, thumb) => actions.slackFile(team, channel, m, id, thumb) : undefined}
      />
      {workBar}
      <SlackComposer
        key={ts}
        placeholder="Reply in the thread"
        disabled={!connected}
        agents={agents}
        people={people}
        send={(text, mentions, who) => actions.slackSend(team, channel, text, ts, mentions, who)}
        upload={canFiles ? (files, text, mentions, who) => actions.slackUpload(team, channel, files, text, ts, mentions, who) : undefined}
      />
    </>
  );
}
