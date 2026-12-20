// A mate's Slack threads, nested under its row in the sidebar (design: "Mate
// chat · desktop"): every place yardd reports for an agent, newest first, and
// the route that opens that conversation.
import type { SlackPlace } from "./protocol";
import type { Route } from "./store";

/** The places whose conversation belongs to this mate, newest first. */
export function mateThreads(places: SlackPlace[] | undefined, agentId: string): SlackPlace[] {
  return (places ?? [])
    .filter((p) => p.agentId === agentId)
    .slice()
    .sort((a, b) => b.at - a.at);
}

/** An agent's app can access a place the owner's personal inbox cannot. */
export function placeRoute(place: SlackPlace): Route | null {
  const [team, channel] = place.key.split("/");
  if (!team || !channel || !place.sessionId) return null;
  return { page: "session", id: place.sessionId };
}

/** What yardd names the place: "#general · thread · <subject>", or the channel. */
export function placeLabel(place: SlackPlace): string {
  return place.name;
}

/** "thread" beside a place that is one, unless its name already says so. */
export function placeKind(place: SlackPlace): string | null {
  const [, , thread] = place.key.split("/");
  if (!thread) return null;
  return place.name.toLowerCase().includes("thread") ? null : "thread";
}

/** Keep an older selection visible when folding a long list back to the preview. */
export function threadPreview(threads: SlackPlace[], current?: string): SlackPlace[] {
  const preview = threads.slice(0, 3);
  if (current && !preview.some((p) => p.sessionId === current)) {
    const selected = threads.find((p) => p.sessionId === current);
    if (selected) preview[preview.length - 1] = selected;
  }
  return preview;
}

/** yardd prefixes a thread with its channel. Give the topic the full first line. */
export function threadTitle(place: SlackPlace) {
  const separator = " · thread · ";
  const split = place.name.indexOf(separator);
  if (split > 0 && place.key.split("/")[2]) {
    const topic = place.name.slice(split + separator.length).trim();
    if (topic) {
      return { subject: topic.replace(/\*([^*]+)\*/g, "$1"), channel: place.name.slice(0, split) };
    }
  }
  return { subject: place.name, channel: null };
}
