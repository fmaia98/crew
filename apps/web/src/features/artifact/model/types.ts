import type { ComponentType } from "react";
import type { Actions } from "@/entities/yard";
import type { Artifact, ArtifactPatch, ArtifactRef } from "@/shared/api";

export interface ArtifactViewProps {
  artifact: Artifact;
  editPending: boolean;
  previous?: ArtifactRef[];
  activity?: string;
  actions: Actions;
  edit(patch: ArtifactPatch, options?: { change?: string; sendNow?: boolean }): Promise<{ error?: string }>;
  openArtifact(id: string): void;
}

export interface ArtifactRenderer {
  label: string;
  icon: string;
  Card?: ComponentType<{ artifact: Artifact }>;
  View?: ComponentType<ArtifactViewProps>;
}
