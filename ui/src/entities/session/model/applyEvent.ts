import type { AgentEvent, Item, ToolItem } from "@/shared/api";

function inTurn(items: Item[], match: (it: Item) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (startsTurn(items[i])) return -1;
    if (match(items[i])) return i;
  }
  return -1;
}

function startsTurn(it: Item): boolean {
  return it.kind === "user" && !it.steered;
}

function askedOf(a: Extract<Item, { kind: "approval" }>): ToolItem["asked"] {
  if (a.decision === null) return a.unanswered ? "unanswered" : "waiting";
  return a.decision === "deny" ? "denied" : undefined;
}

function markAsked(items: Item[], from: number, approval: Extract<Item, { kind: "approval" }>): Item[] {
  if (!approval.itemId) return items;
  const asked = askedOf(approval);
  return items.map((it, i) => {
    if (i < from || it.kind !== "tool" || it.itemId !== approval.itemId) return it;
    const { asked: _, ...rest } = it;
    return asked ? { ...rest, asked } : rest;
  });
}

function turnStart(items: Item[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (startsTurn(items[i])) return i + 1;
  return 0;
}

export function applyEvent(items: Item[], ev: AgentEvent, seq: number): Item[] {
  const key = `e${seq}`;
  switch (ev.type) {
    case "artifact": {
      const index = items.findIndex((item) => item.kind === "artifact" && item.artifact.id === ev.artifact.id);
      const edit = ev.userEdit ? { pendingEdit: seq } : {};
      if (index < 0) return [...items, { kind: "artifact", key, artifact: ev.artifact, ...edit }];
      const item = items[index];
      if (item.kind !== "artifact" || item.artifact.revision >= ev.artifact.revision) return items;
      const updated = items.slice();
      const previous = item.artifact.kind === "board" && item.artifact.turn !== ev.artifact.turn ? [...(item.previous ?? []), item.artifact] : item.previous;
      updated[index] = { ...item, artifact: ev.artifact, ...edit, ...(previous ? { previous } : {}) };
      return updated;
    }
    case "artifact_edits_sent":
      return items.map((item) =>
        item.kind === "artifact" && item.pendingEdit != null && item.pendingEdit <= ev.through ? { ...item, pendingEdit: undefined } : item,
      );
    case "user_message":
      return [
        ...items,
        {
          kind: "user",
          key,
          text: ev.text,
          ...(ev.attachments?.length ? { attachments: ev.attachments } : {}),
          ...(ev.at != null ? { at: ev.at } : {}),
          ...(ev.steered ? { steered: true } : {}),
          ...(ev.origin && ev.origin.kind !== "user" ? { origin: ev.origin } : {}),
        },
      ];
    case "reasoning_delta":
    case "reasoning": {
      const i = inTurn(items, (it) => it.kind === "reasoning" && it.itemId === ev.itemId);
      const streaming = ev.type === "reasoning_delta";
      if (i < 0) return ev.text ? [...items, { kind: "reasoning", key, itemId: ev.itemId, text: ev.text, streaming }] : items;
      const next = items.slice();
      const cur = next[i] as Extract<Item, { kind: "reasoning" }>;
      next[i] = { ...cur, text: streaming ? cur.text + ev.text : ev.text || cur.text, streaming };
      return next;
    }
    case "assistant_delta": {
      const i = inTurn(items, (it) => it.kind === "assistant" && it.itemId === ev.itemId);
      if (i < 0) return [...items, { kind: "assistant", key, itemId: ev.itemId, text: ev.text, streaming: true }];
      const next = items.slice();
      const cur = next[i] as Extract<Item, { kind: "assistant" }>;
      next[i] = { ...cur, text: cur.text + ev.text };
      return next;
    }
    case "assistant_message": {
      const i = inTurn(items, (it) => it.kind === "assistant" && it.itemId === ev.itemId);
      if (i < 0) return [...items, { kind: "assistant", key, itemId: ev.itemId, text: ev.text, streaming: false, ...(ev.at != null ? { at: ev.at } : {}) }];
      const next = items.slice();
      next[i] = { ...(next[i] as Extract<Item, { kind: "assistant" }>), text: ev.text, streaming: false, ...(ev.at != null ? { at: ev.at } : {}) };
      return next;
    }
    case "tool_started": {
      const tool: ToolItem = { kind: "tool", key, itemId: ev.itemId, toolKind: ev.kind, title: ev.title, detail: ev.detail, state: "running" };
      if (ev.input != null) tool.input = ev.input;
      if (ev.agent) tool.agent = ev.agent;
      if (ev.parent) tool.parent = ev.parent;
      if (ev.agent) {
        const i = items.findIndex((it) => it.kind === "tool" && it.agent && it.itemId === ev.itemId);
        if (i >= 0) {
          const old = items[i] as ToolItem;
          const next = items.slice();
          next[i] = { ...tool, key: old.key, detail: tool.detail || old.detail };
          return next;
        }
      }
      const from = turnStart(items);
      for (let i = items.length - 1; i >= from; i--) {
        const it = items[i];
        if (it.kind !== "approval" || it.itemId !== ev.itemId) continue;
        const asked = askedOf(it);
        if (asked) tool.asked = asked;
        break;
      }
      return [...items, tool];
    }
    case "tool_completed": {
      const from = turnStart(items);
      return items.map((it, i) =>
        (i >= from || (it.kind === "tool" && it.agent)) && it.kind === "tool" && it.itemId === ev.itemId
          ? { ...it, state: ev.ok ? "ok" : "failed", output: ev.output ?? null, ...(ev.ms != null ? { ms: ev.ms } : {}), ...(ev.app ? { app: ev.app } : {}) }
          : it,
      );
    }
    case "file_change":
      return ev.files.length ? [...items, { kind: "diff", key, files: ev.files }] : items;
    case "approval_request": {
      const approval: Extract<Item, { kind: "approval" }> = {
        kind: "approval",
        key,
        requestId: ev.requestId,
        approvalKind: ev.kind,
        title: ev.title,
        detail: ev.detail,
        decision: null,
      };
      if (ev.itemId) approval.itemId = ev.itemId;
      if (ev.at != null) approval.askedAt = ev.at;
      if (ev.questions?.length) approval.questions = ev.questions;
      return markAsked([...items, approval], turnStart(items), approval);
    }
    case "approval_resolved": {
      const from = turnStart(items);
      let resolved: Extract<Item, { kind: "approval" }> | undefined;
      const next = items.map((it, i) => {
        if (i >= from && it.kind === "approval" && it.requestId === ev.requestId) {
          resolved = { ...it, decision: ev.decision, ...(ev.at != null ? { answeredAt: ev.at } : {}), ...(ev.answers ? { answers: ev.answers } : {}) };
          return resolved;
        }
        return it;
      });
      return resolved ? markAsked(next, from, resolved) : next;
    }
    case "turn_started":
      return [...items, { kind: "turn", key, start: ev.at, status: "running" }];
    case "turn_completed": {
      let open = -1;
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].kind === "turn") {
          open = i;
          break;
        }
      }
      const goesOn = new Set(
        ev.status === "completed" ? items.flatMap((it) => (it.kind === "tool" && it.agent && it.state === "running" ? [it.itemId] : [])) : [],
      );
      return items.map((it, i) => {
        if (i === open && it.kind === "turn") return { ...it, end: ev.at, status: ev.status };
        if ((it.kind === "assistant" || it.kind === "reasoning") && it.streaming) return { ...it, streaming: false };
        if (it.kind === "tool" && it.state === "running" && !goesOn.has(it.itemId) && !(it.parent && goesOn.has(it.parent))) {
          return { ...it, state: "failed" as const, ...(it.asked === "waiting" ? { asked: "unanswered" as const } : {}) };
        }
        if (it.kind === "tool" && it.asked === "waiting") return { ...it, asked: "unanswered" as const };
        if (it.kind === "approval" && it.decision === null) return { ...it, unanswered: true };
        return it;
      });
    }
    case "error": {
      const last = items[items.length - 1];
      if (last?.kind === "error" && last.message === ev.message) return items;
      return [...items, { kind: "error", key, message: ev.message }];
    }
    case "connector_request":
      return [...items, { kind: "connector", key, requestId: ev.requestId, service: ev.service, reason: ev.reason }];
    case "connector_resolved":
      return items.map((it) => (it.kind === "connector" && it.requestId === ev.requestId ? { ...it, outcome: ev.outcome } : it));
    case "design_request":
      return [
        ...items,
        {
          kind: "design",
          key,
          requestId: ev.requestId,
          brief: ev.brief,
          screens: ev.screens ?? [],
          sizes: ev.sizes ?? [],
          directions: ev.directions ?? 1,
          files: ev.files ?? [],
        },
      ];
    case "design_resolved":
      return items.map((it) =>
        it.kind === "design" && it.requestId === ev.requestId ? { ...it, outcome: ev.outcome, ...(ev.session ? { session: ev.session } : {}) } : it,
      );
    case "design_handback": {
      const { type: _, ...handback } = ev;
      return [...items, { kind: "design_handback", key, handback }];
    }
    case "note":
      return [...items, ev.session ? { kind: "note", key, text: ev.text, session: ev.session } : { kind: "note", key, text: ev.text }];
    case "queued":
      return [...items, { kind: "queued", key, reason: ev.reason }];
    default:
      return items;
  }
}
