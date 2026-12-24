import type { SlackPlace } from "@/shared/api";
import type { Route } from "@/shared/config";

export function mateThreads(places: SlackPlace[] | undefined, agentId: string): SlackPlace[] {
  return (places ?? [])
    .filter((p) => p.agentId === agentId)
    .slice()
    .sort((a, b) => b.at - a.at);
}

export function placeRoute(place: SlackPlace): Route | null {
  const [team, channel] = place.key.split("/");
  if (!team || !channel || !place.sessionId) return null;
  return { page: "session", id: place.sessionId };
}

export function placeLabel(place: SlackPlace): string {
  return place.name;
}

export function placeKind(place: SlackPlace): string | null {
  const [, , thread] = place.key.split("/");
  if (!thread) return null;
  return place.name.toLowerCase().includes("thread") ? null : "thread";
}

export function threadPreview(threads: SlackPlace[], current?: string): SlackPlace[] {
  const preview = threads.slice(0, 3);
  if (current && !preview.some((p) => p.sessionId === current)) {
    const selected = threads.find((p) => p.sessionId === current);
    if (selected) preview[preview.length - 1] = selected;
  }
  return preview;
}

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
