import { MarkdownEditor } from "@/entities/file";
import type { Artifact } from "@/shared/api";
import type { ArtifactViewProps } from "../model/types";

export function MarkdownCard({ artifact }: { artifact: Artifact }) {
  const preview = typeof artifact.data.preview === "string" ? artifact.data.preview : "";
  return preview ? <p className="artifact-preview-text">{preview}</p> : null;
}

export function MarkdownArtifactView({ artifact }: ArtifactViewProps) {
  const path = typeof artifact.data.path === "string" ? artifact.data.path : "";
  if (!path) return <p className="artifact-state muted">This artifact has no linked Markdown file.</p>;
  return <MarkdownEditor key={path} path={path} fallback={typeof artifact.data.preview === "string" ? artifact.data.preview : undefined} />;
}
