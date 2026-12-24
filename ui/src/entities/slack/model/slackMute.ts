import { useSyncExternalStore } from "react";
import type { SlackConversation } from "@/shared/api";

const KEY = "yard.slack.mutedChannels";
const listeners = new Set<() => void>();
let cached: { raw: string | null; channels: ReadonlySet<string> } | undefined;

const slackChannelKey = (team: string, channel: string) => JSON.stringify([team, channel]);

function snapshot(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(KEY);
    if (cached?.raw === raw) return cached.channels;
    const parsed: unknown = JSON.parse(raw ?? "[]");
    const channels = new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
    cached = { raw, channels };
  } catch {
    cached ??= { raw: null, channels: new Set() };
  }
  return cached.channels;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export const useMutedSlackChannels = () => useSyncExternalStore(subscribe, snapshot);

export function setSlackChannelMuted(team: string, channel: string, muted: boolean) {
  const channels = new Set(snapshot());
  const id = slackChannelKey(team, channel);
  if (muted) channels.add(id);
  else channels.delete(id);
  let saved = cached?.raw ?? null;
  try {
    const raw = JSON.stringify([...channels]);
    localStorage.setItem(KEY, raw);
    saved = raw;
  } catch {}
  cached = { raw: saved, channels };
  for (const listener of listeners) listener();
}

export function slackChannelMuted(c: SlackConversation, legacy: ReadonlySet<string>): boolean {
  return (c.kind === "channel" || c.kind === "group") && (c.muted ?? legacy.has(slackChannelKey(c.team, c.id)));
}

export function slackInboxWithMutes(inbox: SlackConversation[], muted: ReadonlySet<string>): SlackConversation[] {
  if (!muted.size) return inbox;
  return inbox.map((c) => {
    if (c.muted != null || !slackChannelMuted(c, muted)) {
      return c;
    }
    return { ...c, unread: c.mentions ?? 0 };
  });
}
