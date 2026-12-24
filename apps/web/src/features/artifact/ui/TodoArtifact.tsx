import { type DragEvent, type FormEvent, type PointerEvent, useRef, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { Artifact, ArtifactRef } from "@/shared/api";
import { Icon, PLUS, SelectPicker } from "@/shared/ui";
import type { ArtifactViewProps } from "../model/types";
import { useArtifact } from "../model/useArtifact";

const statuses = {
  pending: "Pending",
  in_progress: "In progress",
  done: "Done",
  blocked: "Blocked",
};
type Status = keyof typeof statuses;
interface Step {
  id: string;
  text: string;
  status: Status;
  detail?: string;
  user?: boolean;
}

function stepsOf(artifact?: Artifact): Step[] {
  const steps = artifact?.data.items;
  if (!Array.isArray(steps)) return [];
  return steps.filter((step) => step && typeof step.id === "string" && typeof step.text === "string" && Object.hasOwn(statuses, step.status));
}

const progress = (steps: Step[]) => `${steps.filter((step) => step.status === "done").length} of ${steps.length}`;

function StepMark({ status }: { status: Status }) {
  return (
    <span className={`todo-mark todo-${status}`} aria-hidden="true">
      {status === "done" && <Icon d="m5 12 4 4 10-10" size={12} />}
      {status === "in_progress" && <span className="mark mark-working" />}
      {status === "blocked" && <Icon d="M12 6v7m0 4v.01" size={12} />}
    </span>
  );
}

export function TodoCard({ artifact }: { artifact: Artifact }) {
  const steps = stepsOf(artifact);
  return (
    <div className="todo-card-list">
      {steps.slice(0, 4).map((step) => (
        <div key={step.id} className={`todo-card-step todo-step-${step.status}`}>
          <StepMark status={step.status} />
          <span>{step.text}</span>
        </div>
      ))}
      {!steps.length && <span className="muted">No plan items.</span>}
    </div>
  );
}

function TodoMeter({ steps }: { steps: Step[] }) {
  return (
    <span className="todo-meter" aria-hidden="true">
      {steps.map((step) => (
        <span className={`todo-meter-${step.status}`} key={step.id} />
      ))}
    </span>
  );
}

export function TodoProgress({
  reference,
  actions,
  onOpen,
}: {
  reference: ArtifactRef;
  actions: Actions;
  onOpen(id: string, opener: HTMLButtonElement): void;
}) {
  const { artifact } = useArtifact(reference, actions);
  const steps = stepsOf(artifact);
  if (!steps.length) return null;
  const current = steps.find((step) => step.status === "in_progress");
  return (
    <button className="btn todo-progress" type="button" onClick={(event) => onOpen(reference.id, event.currentTarget)}>
      {current && <StepMark status={current.status} />}
      <span className="todo-progress-label">
        <strong>{progress(steps)}</strong>
        {current && ` · ${current.detail || current.text}`}
      </span>
      <TodoMeter steps={steps} />
      <span className="muted">Plan</span>
    </button>
  );
}

export function TodoView({ artifact, edit, editPending }: ArtifactViewProps) {
  const steps = stepsOf(artifact);
  const [entry, setEntry] = useState("");
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const touchDrag = useRef<{ pointer: number; id: string; over?: string } | null>(null);
  const [undo, setUndo] = useState<{ revision: number; steps: Step[] }>();
  const current = steps.find((step) => step.status === "in_progress");
  const blocked = steps.filter((step) => step.status === "blocked").length;

  async function save(next: Step[], change: string, remember = true) {
    if (saving) return false;
    setSaving(true);
    const result = await edit({ summary: progress(next), data: { items: next } }, { change });
    if (!result.error) setUndo(remember ? { revision: artifact.revision + 1, steps } : undefined);
    setSaving(false);
    return !result.error;
  }

  function setStatus(step: Step, status: Status) {
    if (status === step.status) return;
    void save(
      steps.map((item) => (item.id === step.id ? { ...item, status, user: true } : item)),
      `marked “${step.text}” ${statuses[status].toLowerCase()}`,
    );
  }

  function move(id: string, to: number) {
    const from = steps.findIndex((step) => step.id === id);
    if (from < 0 || to < 0 || to >= steps.length || from === to) return;
    const next = steps.slice();
    const [step] = next.splice(from, 1);
    next.splice(to, 0, { ...step, user: true });
    void save(next, `moved “${step.text}” to step ${to + 1}`);
  }

  function drop(event: DragEvent, index: number) {
    if (!dragging) return;
    event.preventDefault();
    move(dragging, index);
    setDragging(null);
    setOver(null);
  }

  function startTouchDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (event.pointerType !== "touch" || saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    touchDrag.current = { pointer: event.pointerId, id };
    setDragging(id);
  }

  function moveTouchDrag(event: PointerEvent<HTMLButtonElement>) {
    const active = touchDrag.current;
    if (!active || active.pointer !== event.pointerId) return;
    active.over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-todo-step]")?.dataset.todoStep;
    setOver(active.over && active.over !== active.id ? active.over : null);
  }

  function finishTouchDrag(event: PointerEvent<HTMLButtonElement>, dropped: boolean) {
    const active = touchDrag.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (dropped && active.over)
      move(
        active.id,
        steps.findIndex((step) => step.id === active.over),
      );
    touchDrag.current = null;
    setDragging(null);
    setOver(null);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const text = entry.trim();
    if (!text) return;
    const added = { id: `user-${crypto.randomUUID?.() ?? Date.now()}`, text, status: "pending", user: true } as const;
    if (await save([...steps, added], `added “${text}”`)) setEntry((current) => (current === entry ? "" : current));
  }

  async function sendNow() {
    setSaving(true);
    await edit({ data: { items: steps } }, { sendNow: true });
    setSaving(false);
  }

  return (
    <div className="todo-view">
      <div className="todo-overview">
        <strong>{progress(steps)}</strong>
        <TodoMeter steps={steps} />
        {artifact.source && <span className="muted small">{artifact.source}</span>}
        {blocked > 0 && <span className="warn small">{blocked} blocked</span>}
      </div>
      {current && <p className="todo-current">{current.detail || current.text}</p>}
      {steps.length ? (
        <ol className="todo-steps">
          {steps.map((step, index) => (
            <li
              key={step.id}
              data-todo-step={step.id}
              className={`todo-step todo-step-${step.status}${over === step.id ? " todo-drop-target" : ""}`}
              onDragOver={(event) => {
                if (!dragging || dragging === step.id) return;
                event.preventDefault();
                setOver(step.id);
              }}
              onDrop={(event) => drop(event, index)}
            >
              <button
                type="button"
                className="btn-icon todo-grip"
                aria-label={`Move ${step.text} with arrow keys`}
                draggable={!saving}
                disabled={saving}
                onPointerDown={(event) => startTouchDrag(event, step.id)}
                onPointerMove={moveTouchDrag}
                onPointerUp={(event) => finishTouchDrag(event, true)}
                onPointerCancel={(event) => finishTouchDrag(event, false)}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", step.id);
                  setDragging(step.id);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  move(step.id, index + (event.key === "ArrowUp" ? -1 : 1));
                }}
              >
                <Icon d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" size={14} />
              </button>
              <button
                type="button"
                className="btn-icon todo-check"
                aria-label={`Mark ${step.text} ${step.status === "done" ? "pending" : "done"}`}
                aria-pressed={step.status === "done"}
                disabled={saving}
                onClick={() => setStatus(step, step.status === "done" ? "pending" : "done")}
              >
                <StepMark status={step.status} />
              </button>
              <div className="todo-step-copy">
                <span>{step.text}</span>
                {step.detail && <div className={`small ${step.status === "blocked" ? "warn" : "muted"}`}>{step.detail}</div>}
                {step.user && <div className="muted small">Edited by you</div>}
              </div>
              <SelectPicker
                className="todo-status"
                label={`Status for ${step.text}`}
                value={step.status}
                disabled={saving}
                onChange={(value) => setStatus(step, value)}
                options={(Object.keys(statuses) as Status[]).map((value) => ({ value, label: statuses[value] }))}
              />
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No plan items yet.</p>
      )}
      <form className="todo-add" onSubmit={add}>
        <input aria-label="New plan item" placeholder="Add a step" value={entry} onChange={(event) => setEntry(event.target.value)} maxLength={500} />
        <button type="submit" className="btn-icon" aria-label="Add step" disabled={saving || !entry.trim()}>
          <Icon d={PLUS} />
        </button>
      </form>
      {editPending && (
        <div className="todo-edit-notice">
          <span>Your edits are queued for the next turn.</span>
          <button type="button" className="btn btn-small" disabled={saving} onClick={sendNow}>
            Send now
          </button>
          {undo?.revision === artifact.revision && (
            <button type="button" className="btn-text" disabled={saving} onClick={() => void save(undo.steps, "undid the last plan edit", false)}>
              Undo edit
            </button>
          )}
        </div>
      )}
    </div>
  );
}
