import { useLayoutEffect, useRef, useState } from "react";
import { AGENT_NAME_MAX, agentHost, cleanName, nameProblem, onHost } from "@/entities/agent";
import type { Actions, State } from "@/entities/yard";
import type { Agent } from "@/shared/api";

export function InPlace({
  value,
  label,
  empty,
  problem,
  maxLength,
  onSave,
  className = "",
}: {
  value: string;
  label: string;
  empty?: string;
  problem?(text: string): string | null;
  maxLength: number;
  onSave(text: string): Promise<string | null>;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const problemId = `in-place-${label.replace(/\W+/g, "-").toLowerCase()}`;
  useLayoutEffect(() => {
    if (!editing) return;
    field.current?.focus();
    field.current?.select();
  }, [editing]);
  const cancel = () => {
    setEditing(false);
    setError(null);
  };
  const commit = async () => {
    if (saving.current) return;
    const next = text.trim();
    if (next === value) return cancel();
    const why = problem?.(next) ?? null;
    if (why) return setError(why);
    saving.current = true;
    const failed = await onSave(next);
    saving.current = false;
    if (failed) setError(failed);
    else setEditing(false);
  };
  if (!editing)
    return (
      <button
        type="button"
        className={`btn-quiet in-place${value ? "" : " in-place-empty"} ${className}`}
        title={label}
        onClick={() => {
          setText(value);
          setError(null);
          setEditing(true);
        }}
      >
        <span className="in-place-text">{value || empty}</span>
      </button>
    );
  return (
    <span className={`in-place-edit ${className}`}>
      <input
        ref={field}
        className="field in-place-input"
        aria-label={label}
        aria-invalid={!!error}
        aria-describedby={error ? problemId : undefined}
        value={text}
        maxLength={maxLength}
        enterKeyHint="done"
        placeholder={empty}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }
        }}
        onBlur={() => !error && void commit()}
      />
      {error && (
        <span id={problemId} className="small in-place-problem" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export function AgentName({ state, actions, agent }: { state: State; actions: Actions; agent: Agent }) {
  return (
    <InPlace
      value={agent.name}
      label="Rename"
      maxLength={AGENT_NAME_MAX + 8}
      problem={(text) => nameProblem(text, onHost(state.agents, agentHost(agent)), agent.id)}
      onSave={async (name) => (await actions.saveAgent({ id: agent.id, name: cleanName(name) })).error ?? null}
    />
  );
}

export function AgentAbout({ actions, agent, className }: { actions: Actions; agent: Agent; className?: string }) {
  return (
    <InPlace
      value={agent.about}
      label="What it is for"
      empty="Add what it is for"
      maxLength={160}
      className={className}
      onSave={async (about) => (await actions.saveAgent({ id: agent.id, about })).error ?? null}
    />
  );
}
