import { type RefObject, useRef, useState } from "react";
import { AGENT_COLORS, AGENT_FACES, AgentAvatar, faceOf, isCustomColor, matePaint } from "@/entities/agent";
import type { Actions } from "@/entities/yard";
import type { Agent, AgentColor, AgentFace } from "@/shared/api";
import { AnchoredPopover } from "@/shared/ui";
import { CustomColour } from "./CustomColour";

export function AgentFaceButton({
  actions,
  agent,
  size,
  busy = false,
  className = "",
}: {
  actions: Actions;
  agent: Agent;
  size: "sm" | "lg" | "xl";
  busy?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        ref={anchor}
        className={`btn-quiet agent-face-button ${className}`}
        aria-label={`Face and colour of ${agent.name}`}
        title="Change its face and colour"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <AgentAvatar agent={agent} size={size} busy={busy} />
      </button>
      {open && <AgentLook actions={actions} agent={agent} anchor={anchor} onClose={() => setOpen(false)} />}
    </>
  );
}

function AgentLook({ actions, agent, anchor, onClose }: { actions: Actions; agent: Agent; anchor: RefObject<HTMLButtonElement | null>; onClose(): void }) {
  const [look, setLook] = useState<{ face: AgentFace; color: AgentColor }>(() => ({ face: faceOf(agent), color: agent.color }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [custom, setCustom] = useState(() => matePaint(agent.color).accent);
  const pick = async (next: { face: AgentFace; color: AgentColor }) => {
    const before = look;
    setSaving(true);
    setLook(next);
    setError(null);
    const r = await actions.saveAgent({ id: agent.id, face: next.face, color: next.color });
    setSaving(false);
    if (r.error) {
      setLook(before);
      setError(r.error);
    }
  };
  return (
    <AnchoredPopover anchor={anchor} label={`Face and colour of ${agent.name}`} variant="agent-look-popover" onClose={onClose}>
      <div className="agent-look-head">
        <AgentAvatar agent={{ id: agent.id, ...look }} size="lg" />
        <span className="agent-look-title">
          <strong>{agent.name}</strong>
          <span className="muted small">Face and colour</span>
        </span>
      </div>
      <div className="agent-look-grid" role="group" aria-label="Face">
        {AGENT_FACES.map((f) => (
          <button
            key={f}
            type="button"
            className="btn-icon agent-face-option agent-look-option"
            aria-label={`Face: ${f}`}
            aria-pressed={look.face === f}
            title={f}
            disabled={saving}
            onClick={() => void pick({ ...look, face: f })}
          >
            <AgentAvatar agent={{ id: `${agent.id}-${f}`, color: look.color, face: f }} size="md" still={look.face !== f} />
          </button>
        ))}
      </div>
      <div className="agent-look-grid" role="group" aria-label="Colour">
        {AGENT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className="btn-icon agent-swatch"
            aria-label={`Colour: ${c}`}
            aria-pressed={look.color === c}
            title={c}
            disabled={saving}
            onClick={() => {
              setCustom(matePaint(c).accent);
              void pick({ ...look, color: c });
            }}
          >
            <span className="agent-swatch-dot" style={{ backgroundColor: matePaint(c).accent }} />
          </button>
        ))}
      </div>
      <div className="agent-custom-colour">
        <CustomColour value={custom} disabled={saving} onChange={setCustom} />
        <button
          type="button"
          className="btn btn-quiet"
          disabled={saving || !isCustomColor(custom) || custom === look.color}
          onClick={() => {
            if (isCustomColor(custom)) void pick({ ...look, color: custom });
          }}
        >
          Apply custom colour
        </button>
      </div>
      {error && (
        <div className="small error-line" role="alert">
          {error}
        </div>
      )}
    </AnchoredPopover>
  );
}
