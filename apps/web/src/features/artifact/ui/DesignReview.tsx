import { useEffect, useState } from "react";
import { frameLabel } from "@/entities/design";
import type { Artifact } from "@/shared/api";
import { commentChange, type DesignComment, designData, revisionMessage, sizeOf } from "../lib/designData";
import type { ArtifactViewProps } from "../model/types";
import { Board } from "./DesignBoard";
import { type Draft, Frame } from "./DesignFrame";

type Filter = "both" | "desktop" | "iphone";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "both", label: "Both" },
  { id: "desktop", label: "Desktop" },
  { id: "iphone", label: "iPhone" },
];

let made = 0;
const newId = () => `c${Date.now().toString(36)}${(made++).toString(36)}`;

export function DesignView({ artifact, actions, edit }: ArtifactViewProps) {
  const d = designData(artifact.data);
  const latest = d.rounds[d.rounds.length - 1]?.round ?? null;
  const [picked, setPicked] = useState<number | null>(null);
  const round = d.rounds.find((r) => r.round === picked) ?? d.rounds[d.rounds.length - 1];
  useEffect(() => setPicked(null), [latest]);
  const [filter, setFilter] = useState<Filter>("both");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ask, setAsk] = useState("");
  const [sending, setSending] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  if (!round) return <p className="artifact-state muted">No frames yet. They show here when the first round is in.</p>;

  const frames = round.frames.filter((f) => filter === "both" || sizeOf(f) === filter);
  const columns = d.directions.length ? d.directions : ["?"];
  const byDirection = (letter: string) => frames.filter((f) => (letter === "?" ? true : f.startsWith(`${letter}-`)));
  const other = d.directions.length ? frames.filter((f) => !d.directions.some((l) => f.startsWith(`${l}-`))) : [];
  const unsent = d.comments.filter((c) => c.round === round.round && !c.sent);

  const save = async (next: Draft) => {
    const c: DesignComment = { id: newId(), round: round.round, frame: next.frame, x: next.x, y: next.y, text: next.text.trim() };
    const result = await edit({ data: { comments: [...d.comments, c] } }, { change: commentChange(c) });
    return !result.error;
  };
  const remove = (id: string) => {
    const gone = d.comments.find((c) => c.id === id);
    if (!gone) return;
    void edit(
      { data: { comments: d.comments.filter((c) => c.id !== id) } },
      { change: `Removed the comment on ${frameLabel(gone.frame)} (R${gone.round}): ${gone.text}` },
    );
  };
  const revise = async () => {
    if (!ask.trim() && !unsent.length) return;
    setSending(true);
    const text = revisionMessage(ask, d.comments, round.round);
    if (unsent.length) {
      const ids = new Set(unsent.map((c) => c.id));
      const result = await edit(
        { data: { comments: d.comments.map((c) => (ids.has(c.id) ? { ...c, sent: true } : c)) } },
        { change: `Sent ${unsent.length === 1 ? "1 comment" : `${unsent.length} comments`} on round ${round.round} with a revision request` },
      );
      if (result.error) return setSending(false);
    }
    actions.send(artifact.sessionId, text);
    setAsk("");
    setSending(false);
  };

  const pick = async (letter: string) => {
    setPickError(null);
    setPicking(letter);
    const result = await actions.pickDesign(artifact.sessionId, letter, round.round);
    setPicking(null);
    if (result.error) setPickError(result.error);
  };
  const writing = d.picked?.status === "writing";
  const pickState = (letter: string) => {
    const p = d.picked;
    if (!p || p.direction !== letter || p.round !== round.round) return null;
    if (p.status === "writing") return "Claude is writing its spec…";
    if (p.status === "done") return "Picked · handed back";
    return null;
  };

  const column = (title: string, list: string[], letter?: string) => (
    <section key={title} className="design-direction" aria-label={title}>
      <div className="design-direction-head">
        <h3 className="design-direction-title">{title}</h3>
        <span className="spacer" />
        {letter &&
          (pickState(letter) ? (
            <span className={`design-picked ${d.picked?.status === "writing" ? "writing" : ""}`} role="status">
              {pickState(letter)}
            </span>
          ) : (
            <button type="button" className="btn btn-small" disabled={writing || picking !== null || !list.length} onClick={() => void pick(letter)}>
              Pick {letter}
            </button>
          ))}
      </div>
      {list.length ? (
        list.map((f) => (
          <Frame
            key={`${round.round}/${f}`}
            artifact={artifact}
            round={round.round}
            frame={f}
            comments={d.comments}
            draft={draft}
            setDraft={setDraft}
            save={save}
            remove={remove}
            actions={actions}
          />
        ))
      ) : (
        <p className="muted small">No {filter === "both" ? "" : `${FILTERS.find((x) => x.id === filter)?.label} `}frames in this round.</p>
      )}
    </section>
  );

  return (
    <div className="design-review">
      <div className="design-review-bar">
        {d.rounds.length > 1 && (
          <div className="segmented" role="group" aria-label="Round">
            {d.rounds.map((r) => (
              <button
                key={r.round}
                type="button"
                aria-pressed={r.round === round.round}
                onClick={() => {
                  setDraft(null);
                  setPicked(r.round);
                }}
              >
                R{r.round}
              </button>
            ))}
          </div>
        )}
        <div className="segmented" role="group" aria-label="Frame size">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {d.url && (
          <a className="small design-out" href={d.url} target="_blank" rel="noopener noreferrer">
            Open in Claude Design ↗
          </a>
        )}
      </div>
      {pickError && (
        <p className="error-line small" role="alert">
          {pickError}
        </p>
      )}
      <p className="muted small design-review-hint">
        Round {round.round}
        {round.round !== latest ? ` of ${latest}` : ""}. Click a frame to pin a comment, drag the board to move it, and pinch or ⌘-scroll to zoom.
      </p>
      <Board>
        <div className="design-columns">
          {columns.map((l) => (l === "?" ? column("Frames", byDirection(l)) : column(`Direction ${l}`, byDirection(l), l)))}
          {other.length > 0 && column("Other", other)}
        </div>
      </Board>
      <form
        className="design-revise"
        onSubmit={(e) => {
          e.preventDefault();
          void revise();
        }}
      >
        <textarea
          aria-label="Revision request"
          placeholder={`What should round ${(latest ?? 0) + 1} change?`}
          rows={2}
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
        />
        <div className="design-revise-row">
          <span className="muted small">
            {unsent.length ? `${unsent.length === 1 ? "1 comment" : `${unsent.length} comments`} on R${round.round} go with it` : "Pins you add go with it"}
          </span>
          <span className="spacer" />
          <button type="submit" className="btn-primary btn-claude btn-small" disabled={sending || (!ask.trim() && !unsent.length)}>
            Ask for a revision
          </button>
        </div>
      </form>
    </div>
  );
}

export function DesignArtifactCard({ artifact }: { artifact: Artifact }) {
  const d = designData(artifact.data);
  const last = d.rounds[d.rounds.length - 1];
  if (!last) return null;
  const unsent = d.comments.filter((c) => !c.sent).length;
  return (
    <div className="design-card-preview">
      <div className="design-card-grid" aria-hidden="true">
        {last.frames.slice(0, 8).map((f) => (
          <span key={f} className={sizeOf(f)}>
            {f.slice(0, 1)}
          </span>
        ))}
      </div>
      <p className="small">
        Round {last.round} · {d.directions.length === 1 ? "1 direction" : `${d.directions.length} directions`}
        {d.comments.length > 0 && ` · ${d.comments.length === 1 ? "1 comment" : `${d.comments.length} comments`}${unsent ? `, ${unsent} not sent` : ""}`}
      </p>
    </div>
  );
}
