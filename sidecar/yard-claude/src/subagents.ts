import { resultText, short, toolStarted } from "./tools";

type Event = Record<string, unknown>;

export function createSubagents(cwd: string) {
  const held = new Set<string>();
  const said = new Map<string, string>();

  return {
    child(m: any): Event[] {
      const parent = m.parent_tool_use_id as string;
      const content = m.message?.content;
      if (!Array.isArray(content)) return [];
      const events: Event[] = [];
      for (const block of content) {
        if (m.type === "assistant" && block?.type === "tool_use") events.push(toolStarted(block, cwd, parent));
        else if (m.type === "assistant" && block?.type === "text") said.set(parent, String(block.text ?? ""));
        else if (m.type === "user" && block?.type === "tool_result") {
          events.push({ type: "tool_completed", itemId: block.tool_use_id, ok: !block.is_error, output: short(resultText(block.content), 4000) });
        }
      }
      return events;
    },

    task(m: any): Event[] {
      const id = m.tool_use_id as string | undefined;
      if (!id) return [];
      if (m.subtype === "task_started") {
        if (m.task_type === "local_agent") held.add(id);
        return [];
      }
      if (m.subtype !== "task_notification" || !held.has(id)) return [];
      const output = said.get(id) || String(m.summary ?? "");
      said.delete(id);
      const event: Event = { type: "tool_completed", itemId: id, ok: m.status === "completed", output: short(output, 4000) };
      if (typeof m.usage?.duration_ms === "number") event.ms = m.usage.duration_ms;
      return [event];
    },

    holds(toolUseId: string): boolean {
      return held.has(toolUseId);
    },
  };
}
