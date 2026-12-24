import { useEffect, useRef, useState } from "react";
import { mentionedIds, watchedNotice } from "@/entities/slack";
import type { Actions } from "@/entities/yard";
import type { Item } from "@/shared/api";

function slackTextsOf(item: Item): string[] {
  if (item.kind === "assistant") return [item.text];
  if (item.kind !== "user" || item.origin?.kind !== "slack") return [];
  return item.origin.watched ? (watchedNotice(item.text)?.messages.map((m) => m.text) ?? []) : [item.text];
}

function slackMentionIds(texts: string[], flat: boolean): string[] {
  return texts.flatMap((t) => mentionedIds(t, flat));
}

export function useSlackNames(items: Item[], agentId: string | undefined, actions: Actions): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const ids = items
      .flatMap((item) => slackMentionIds(slackTextsOf(item), item.kind === "user" && item.origin?.kind === "slack" && !!item.origin.watched))
      .filter((id) => !asked.current.has(id));
    if (!ids.length) return;
    for (const id of new Set(ids)) asked.current.add(id);
    let live = true;
    void actions.slackNames([...new Set(ids)], agentId).then((found) => {
      if (live && Object.keys(found).length) setNames((known) => ({ ...known, ...found }));
    });
    return () => {
      live = false;
    };
  }, [items, agentId, actions]);
  return names;
}
