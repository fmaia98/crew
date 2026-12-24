import { useEffect } from "react";
import { mateOfDm, slackChannelMuted, slackInboxWithMutes, useMutedSlackChannels } from "@/entities/slack";
import { type Actions, hostOnline, type State } from "@/entities/yard";

export function useSlackInbox(yardState: State, actions: Actions): { state: State; personal: boolean } {
  const muted = useMutedSlackChannels();
  const personal = yardState.slack?.personalInbox === true;
  const inboxOnline = personal && yardState.connected && (!yardState.slackFrom || hostOnline(yardState, yardState.slackFrom));
  useEffect(() => {
    if (!inboxOnline || !muted.size) return;
    for (const c of yardState.slackInbox) {
      if (c.muted === null && slackChannelMuted(c, muted)) actions.slackMute(c.team, c.id, true, true);
    }
  }, [actions, inboxOnline, muted, yardState.slackInbox]);
  const slackInbox = personal
    ? slackInboxWithMutes(yardState.slackInbox, muted)
    : yardState.slackInbox.filter((c) => mateOfDm(c, yardState.agents, yardState.slack?.agentApps));
  return { state: { ...yardState, slackInbox }, personal };
}
