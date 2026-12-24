import { useEffect, useRef, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { ArtifactRef } from "@/shared/api";
import { Icon } from "@/shared/ui";
import type { ArtifactViewProps } from "../model/types";
import { useArtifact } from "../model/useArtifact";
import { artifactKinds } from "./artifactKinds";

const expand = "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5";
const collapse = "M4 9h5V4m11 5h-5V4m-6 16v-5H4m11 5v-5h5";
const close = "m6 6 12 12M18 6 6 18";

interface ViewProps {
  reference: ArtifactRef;
  previous?: ArtifactRef[];
  activity?: string;
  actions: Actions;
  openArtifact(id: string): void;
  onClose(): void;
  mode: "workspace" | "canvas" | "sheet";
  onExpand?(): void;
  onChat?(): void;
  chatOpen?: boolean;
  editPending?: boolean;
}

export function ArtifactView({ reference, previous, activity, actions, openArtifact, onClose, mode, onExpand, onChat, chatOpen, editPending }: ViewProps) {
  const [retry, setRetry] = useState(0);
  const { artifact, error } = useArtifact(reference, actions, retry);
  const renderer = artifactKinds[reference.kind];
  const View = renderer?.View;
  const text = typeof artifact?.data.preview === "string" ? artifact.data.preview : "";
  const [editError, setEditError] = useState("");
  const save: ArtifactViewProps["edit"] = async (patch, options) => {
    setEditError("");
    const result = await actions.editArtifact(artifact ?? reference, patch, options);
    if (result.error) setEditError(result.error);
    return result;
  };
  return (
    <section className="artifact-view" aria-label={reference.title}>
      <header className="artifact-view-bar">
        {mode === "sheet" && (
          <button type="button" className="btn-icon" aria-label="Close artifact" onClick={onClose}>
            <Icon d={close} size={20} />
          </button>
        )}
        <div className="artifact-view-title">
          <h2 title={reference.title}>{reference.title}</h2>
          <div className="artifact-summary">
            {renderer?.label ?? "Artifact"}
            {reference.summary && ` · ${reference.summary}`}
          </div>
        </div>
        {mode === "canvas" && (
          <button type="button" className="btn btn-small" aria-expanded={!!chatOpen} onClick={onChat}>
            Chat
          </button>
        )}
        {mode !== "sheet" && (
          <button
            type="button"
            className="btn-icon"
            aria-label={mode === "canvas" ? "Collapse canvas" : "Expand to canvas"}
            title={mode === "canvas" ? "Collapse canvas" : "Expand to canvas"}
            onClick={onExpand}
          >
            <Icon d={mode === "canvas" ? collapse : expand} />
          </button>
        )}
      </header>
      {editError && (
        <div className="error-line pad" role="alert">
          {editError}
        </div>
      )}
      <div className="artifact-body">
        {error ? (
          <div className="artifact-state">
            <p className="bad" role="alert">
              {error}
            </p>
            <button type="button" className="btn btn-small" onClick={() => setRetry((value) => value + 1)}>
              Retry
            </button>
          </div>
        ) : !artifact ? (
          <p className="artifact-state muted" role="status">
            Loading artifact…
          </p>
        ) : View ? (
          <View
            artifact={artifact}
            previous={previous}
            activity={activity}
            actions={actions}
            edit={save}
            editPending={!!editPending}
            openArtifact={openArtifact}
          />
        ) : text ? (
          <p className="artifact-preview-text">{text}</p>
        ) : (
          <p className="artifact-state muted">No preview available.</p>
        )}
      </div>
    </section>
  );
}

export function ArtifactSheet(props: Omit<ViewProps, "mode">) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const sheet = dialog.current;
    sheet?.showModal();
    return () => {
      sheet?.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="artifact-sheet"
      aria-label={props.reference.title}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
    >
      <ArtifactView {...props} mode="sheet" />
    </dialog>
  );
}
