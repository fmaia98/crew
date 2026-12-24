import type { Actions } from "@/entities/yard";
import type { ArtifactRef } from "@/shared/api";
import { Icon } from "@/shared/ui";
import { useArtifact } from "../model/useArtifact";
import { artifactKinds } from "./artifactKinds";

function CardPreview({ reference, actions }: { reference: ArtifactRef; actions: Actions }) {
  const { artifact } = useArtifact(reference, actions);
  const Card = artifactKinds[reference.kind]?.Card;
  if (!artifact) return null;
  const text = typeof artifact.data.preview === "string" ? artifact.data.preview : "";
  if (!Card && !text) return null;
  return <div className="artifact-preview">{Card ? <Card artifact={artifact} /> : <p className="artifact-preview-text">{text}</p>}</div>;
}

export function ArtifactCard({
  reference,
  actions,
  selected,
  onOpen,
}: {
  reference: ArtifactRef;
  actions: Actions;
  selected?: boolean;
  onOpen(id: string, opener?: HTMLButtonElement): void;
}) {
  const renderer = artifactKinds[reference.kind];
  const label = renderer?.label ?? "Artifact";
  const details = reference.summary || (reference.revision > 1 ? `v${reference.revision}` : "");
  return (
    <article className={`artifact-card artifact-card-${reference.kind}${selected ? " artifact-card-selected" : ""}`}>
      <CardPreview reference={reference} actions={actions} />
      <div className="artifact-card-row">
        <span className="artifact-kind-icon">
          <Icon d={renderer?.icon ?? artifactKinds.markdown.icon} />
        </span>
        <div className="artifact-card-text">
          <div className="artifact-title" title={reference.title}>
            {reference.title}
          </div>
          <div className="artifact-summary" title={details}>
            {label}
            {details && ` · ${details}`}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-small artifact-open"
          aria-label={`Open ${reference.title}`}
          onClick={(event) => onOpen(reference.id, event.currentTarget)}
        >
          Open
        </button>
      </div>
    </article>
  );
}
