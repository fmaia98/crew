import { useContext } from "react";
import { ImageGallery, linkedImage, SessionImages, Thumbnail } from "@/entities/file";
import type { Artifact } from "@/shared/api";
import type { ArtifactViewProps } from "../model/types";

function artifactImages(artifact: Artifact) {
  const paths = artifact.data.paths;
  return Array.isArray(paths) ? paths.flatMap((path) => (typeof path === "string" ? (linkedImage(path) ?? []) : [])) : [];
}

export function ImagesCard({ artifact }: { artifact: Artifact }) {
  const session = useContext(SessionImages);
  const paths = artifactImages(artifact);
  return paths.length ? (
    <div className="image-card-strip">
      {paths.slice(0, 4).map((asset) => (
        <Thumbnail key={asset.key} asset={asset} session={session} />
      ))}
    </div>
  ) : null;
}

export function ImagesView({ artifact }: ArtifactViewProps) {
  const paths = artifactImages(artifact);
  return <ImageGallery initial={paths[0]} extra={paths} />;
}
